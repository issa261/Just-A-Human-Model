"""
Nexus Intelligence Core — Data Pipeline
=======================================
Production-ready ETL pipeline for fetching, cleaning, normalizing,
classifying, deduplicating, and persisting records into Firestore Native
mode or MongoDB wire protocol (`intelligence-core` -> `records`).

Supports JSON, CSV, REST APIs, GeoJSON, and KML sources within `NEXUS_TIMEOUT`.
All connection strings and credentials are loaded strictly from environment
variables. Never hardcode URIs, API keys, or service-account secrets.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import logging
import os
import re
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

try:
    import requests
except ImportError:  # pragma: no cover
    requests = None  # type: ignore[assignment]

try:
    from dotenv import load_dotenv
except ImportError:  # pragma: no cover
    def load_dotenv() -> bool:
        return False

try:
    from pymongo import MongoClient, UpdateOne
    from pymongo.errors import PyMongoError
except ImportError:  # pragma: no cover
    MongoClient = None  # type: ignore[assignment]
    UpdateOne = None  # type: ignore[assignment]
    PyMongoError = Exception  # type: ignore[misc,assignment]

try:
    from google.cloud import firestore as gcp_firestore
except ImportError:  # pragma: no cover
    gcp_firestore = None  # type: ignore[assignment]


logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
)
logger = logging.getLogger("nexus.pipeline")

ALLOWED_STATUSES = {"validated", "normalized", "flagged", "archived"}
DEFAULT_DB_NAME = "intelligence-core"
DEFAULT_COLLECTION_NAME = "records"


@dataclass(frozen=True)
class PipelineConfig:
    """Runtime configuration resolved purely from environment variables."""

    mongodb_uri: str | None
    gcp_project_id: str | None
    database_name: str
    collection_name: str
    external_sources: tuple[str, ...]
    request_timeout_sec: int = 15

    @classmethod
    def from_env(cls) -> "PipelineConfig":
        load_dotenv()
        raw_sources = (
            os.getenv("NEXUS_SOURCE_A")
            or os.getenv("NEXUS_SOURCE_API_URL")
            or ""
        )
        sources = tuple(s.strip() for s in raw_sources.split(",") if s.strip())
        return cls(
            mongodb_uri=os.getenv("MONGODB_URI") or None,
            gcp_project_id=os.getenv("FIRESTORE_PROJECT_ID")
            or os.getenv("GOOGLE_CLOUD_PROJECT")
            or None,
            database_name=os.getenv("NEXUS_DB_NAME", DEFAULT_DB_NAME).strip()
            or DEFAULT_DB_NAME,
            collection_name=os.getenv("NEXUS_COLLECTION", DEFAULT_COLLECTION_NAME).strip()
            or DEFAULT_COLLECTION_NAME,
            external_sources=sources,
            request_timeout_sec=int(
                os.getenv("NEXUS_TIMEOUT") or os.getenv("NEXUS_TIMEOUT_SEC") or "15"
            ),
        )


def _clean_text(value: Any, max_len: int = 200) -> str:
    """Normalize whitespace, strip control characters, and cap length."""
    if value is None:
        return ""
    text = str(value).strip()
    text = re.sub(r"[\x00-\x1f\x7f]+", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    if text.lower() in {"null", "none", "n/a", "na", "undefined", "-"}:
        return ""
    return text[:max_len]


def _parse_numeric(value: Any) -> float | None:
    """Coerce messy numeric strings (e.g., '$1,250.50 ', '42.0') into float."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return round(float(value), 4)
    cleaned = re.sub(r"[,$\s€£¥]+|\b(SAR|USD|EUR|GBP|PCT|MS)\b", "", str(value), flags=re.IGNORECASE)
    if not cleaned:
        return None
    try:
        return round(float(cleaned), 4)
    except ValueError:
        return None


def _normalize_coordinates(raw: dict[str, Any]) -> str:
    """Normalize lat/lon or GeoJSON coordinates into 'lat, lon' WGS84 format."""
    lat = _parse_numeric(raw.get("lat") or raw.get("latitude"))
    lon = _parse_numeric(raw.get("lon") or raw.get("lng") or raw.get("longitude"))
    if lat is not None and lon is not None and -90 <= lat <= 90 and -180 <= lon <= 180:
        return f"{lat:.6f}, {lon:.6f}"
    coords = raw.get("geo_coordinates") or raw.get("coordinates")
    if isinstance(coords, (list, tuple)) and len(coords) >= 2:
        c_lon = _parse_numeric(coords[0])
        c_lat = _parse_numeric(coords[1])
        if c_lat is not None and c_lon is not None and -90 <= c_lat <= 90 and -180 <= c_lon <= 180:
            return f"{c_lat:.6f}, {c_lon:.6f}"
    if isinstance(coords, str) and "," in coords:
        parts = [p.strip() for p in coords.split(",")]
        if len(parts) == 2:
            p_lat = _parse_numeric(parts[0])
            p_lon = _parse_numeric(parts[1])
            if p_lat is not None and p_lon is not None and -90 <= p_lat <= 90 and -180 <= p_lon <= 180:
                return f"{p_lat:.6f}, {p_lon:.6f}"
    return ""


def _normalize_timestamp(value: Any) -> str:
    """Parse flexible date strings into UTC ISO-8601 format."""
    if isinstance(value, str) and value.strip():
        candidate = value.strip().replace("Z", "+00:00")
        for fmt in (None, "%Y-%m-%d %H:%M:%S", "%Y/%m/%d", "%d-%m-%Y", "%Y-%m-%d"):
            try:
                if fmt is None:
                    dt = datetime.fromisoformat(candidate)
                else:
                    dt = datetime.strptime(candidate, fmt)
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=timezone.utc)
                return dt.astimezone(timezone.utc).isoformat()
            except ValueError:
                continue
    return datetime.now(timezone.utc).isoformat()


def _normalize_url(value: Any) -> str:
    """Canonicalize HTTP/HTTPS URLs and strip tracking query parameters."""
    if not isinstance(value, str) or not value.strip():
        return ""
    candidate = value.strip()
    if not re.match(r"^https?://", candidate, flags=re.IGNORECASE):
        candidate = f"https://{candidate}"
    try:
        parsed = urlparse(candidate)
    except ValueError:
        return ""
    if parsed.scheme.lower() not in {"http", "https"} or not parsed.netloc:
        return ""
    drop_params = {"utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "fbclid", "gclid"}
    filtered_qs = [(k, v) for k, v in parse_qsl(parsed.query) if k.lower() not in drop_params]
    cleaned = parsed._replace(
        scheme=parsed.scheme.lower(),
        netloc=parsed.netloc.lower(),
        path=parsed.path.rstrip("/") or "",
        query=urlencode(filtered_qs),
        fragment="",
    )
    return urlunparse(cleaned)


def _compute_content_hash(
    source: str,
    title: str,
    entity_name: str,
    metric_value: float,
    currency_or_unit: str,
) -> str:
    """Create a deterministic SHA-256 fingerprint for idempotent deduplication."""
    canonical = "|".join(
        [
            source.lower(),
            title.lower(),
            entity_name.lower(),
            f"{metric_value:.4f}",
            currency_or_unit.upper(),
        ]
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def parse_geojson_features(payload: dict[str, Any]) -> list[dict[str, Any]]:
    """Extract normalized dictionaries from a GeoJSON FeatureCollection."""
    features = payload.get("features", [])
    rows: list[dict[str, Any]] = []
    for idx, feat in enumerate(features):
        if not isinstance(feat, dict):
            continue
        props = feat.get("properties") if isinstance(feat.get("properties"), dict) else {}
        geom = feat.get("geometry") if isinstance(feat.get("geometry"), dict) else {}
        coords = geom.get("coordinates")
        row = dict(props)
        if "id" not in row and feat.get("id") is not None:
            row["id"] = feat["id"]
        if "title" not in row:
            row["title"] = row.get("name") or f"Geo Feature #{idx + 1}"
        if coords is not None:
            row["coordinates"] = coords
        if "metric_value" not in row and "amount" not in row and "value" not in row:
            row["metric_value"] = 1
            row.setdefault("currency_or_unit", "GEO")
        row.setdefault("category", "geospatial")
        rows.append(row)
    return rows


def parse_kml_text(kml_text: str) -> list[dict[str, Any]]:
    """Extract Placemark records and WGS84 coordinates from KML XML."""
    root = ET.fromstring(kml_text)
    rows: list[dict[str, Any]] = []
    for idx, elem in enumerate(root.iter()):
        if not elem.tag.endswith("Placemark"):
            continue
        name = ""
        desc = ""
        coords_raw = ""
        for child in elem.iter():
            if child.tag.endswith("name") and child.text:
                name = child.text.strip()
            elif child.tag.endswith("description") and child.text:
                desc = child.text.strip()
            elif child.tag.endswith("coordinates") and child.text:
                coords_raw = child.text.strip().split()[0]
        parts = [p.strip() for p in coords_raw.split(",")] if coords_raw else []
        lon_lat = [parts[0], parts[1]] if len(parts) >= 2 else None
        rows.append(
            {
                "id": f"KML-{idx + 1}",
                "title": name or f"KML Placemark #{idx + 1}",
                "entity_name": name or "KML Feature",
                "category": "geospatial",
                "metric_value": 1,
                "currency_or_unit": "GEO",
                "coordinates": lon_lat,
                "raw_notes": desc,
            }
        )
    return rows


def parse_excel_file(file_path: Path) -> list[dict[str, Any]]:
    """Read the first worksheet of an .xlsx file using Python standard library XML/zipfile."""
    with zipfile.ZipFile(file_path, "r") as zf:
        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            ss_root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in ss_root.iter():
                if si.tag.endswith("}si") or si.tag == "si":
                    parts = [t.text or "" for t in si.iter() if t.tag.endswith("}t") or t.tag == "t"]
                    shared_strings.append("".join(parts))

        sheet_names = sorted(
            n for n in zf.namelist() if n.startswith("xl/worksheets/sheet") and n.endswith(".xml")
        )
        if not sheet_names:
            return []

        sheet_root = ET.fromstring(zf.read(sheet_names[0]))
        rows_data: list[list[str]] = []
        for row_elem in sheet_root.iter():
            if not (row_elem.tag.endswith("}row") or row_elem.tag == "row"):
                continue
            row_vals: list[str] = []
            for cell in row_elem:
                cell_type = cell.attrib.get("t", "")
                val = ""
                if cell_type == "inlineStr":
                    val = "".join(t.text or "" for t in cell.iter() if t.tag.endswith("}t") or t.tag == "t")
                else:
                    v_elem = next((c for c in cell if c.tag.endswith("}v") or c.tag == "v"), None)
                    if v_elem is not None and v_elem.text is not None:
                        if cell_type == "s" and v_elem.text.isdigit():
                            idx = int(v_elem.text)
                            val = shared_strings[idx] if idx < len(shared_strings) else ""
                        else:
                            val = v_elem.text
                row_vals.append(val)
            if any(v.strip() for v in row_vals):
                rows_data.append(row_vals)

        if len(rows_data) < 2:
            return []
        headers = [h.strip() for h in rows_data[0]]
        records: list[dict[str, Any]] = []
        for row in rows_data[1:]:
            record: dict[str, Any] = {}
            for idx, header in enumerate(headers):
                if header:
                    record[header] = row[idx] if idx < len(row) else ""
            records.append(record)
        return records


def fetch_external_data(
    source_type: Literal["api", "json", "csv", "geojson", "kml", "excel"],
    source_location: str,
    timeout_sec: int = 15,
) -> list[dict[str, Any]]:
    """
    Fetch raw records from an external HTTP/HTTPS API or local JSON/CSV/GeoJSON/KML/Excel file.
    """
    if source_type == "api":
        parsed = urlparse(source_location)
        if parsed.scheme not in {"https", "http"} or not parsed.netloc:
            raise ValueError(f"Invalid API URL: {source_location}")

        headers = {"Accept": "application/json"}
        api_token = os.getenv("NEXUS_SOURCE_API_TOKEN")
        if api_token:
            headers["Authorization"] = f"Bearer {api_token}"

        if requests is not None:
            response = requests.get(source_location, headers=headers, timeout=timeout_sec)
            response.raise_for_status()
            payload = response.json()
        else:
            req = urllib.request.Request(source_location, headers=headers)
            with urllib.request.urlopen(req, timeout=timeout_sec) as resp:  # noqa: S310
                payload = json.loads(resp.read().decode("utf-8"))
        if isinstance(payload, dict) and payload.get("type") == "FeatureCollection":
            return parse_geojson_features(payload)
        if isinstance(payload, dict):
            rows = payload.get("records") or payload.get("data") or payload.get("items") or []
        elif isinstance(payload, list):
            rows = payload
        else:
            raise ValueError("API response must be a JSON array or object containing records.")
        return [row for row in rows if isinstance(row, dict)]

    file_path = Path(source_location).resolve()
    if not file_path.exists() or not file_path.is_file():
        raise FileNotFoundError(f"Input file not found: {file_path}")

    if source_type == "excel":
        return parse_excel_file(file_path)

    if source_type == "geojson":
        with file_path.open("r", encoding="utf-8") as handle:
            payload = json.load(handle)
        if not isinstance(payload, dict):
            raise ValueError("GeoJSON file must contain an object.")
        return parse_geojson_features(payload)

    if source_type == "kml":
        return parse_kml_text(file_path.read_text(encoding="utf-8"))

    if source_type == "json":
        with file_path.open("r", encoding="utf-8") as handle:
            payload = json.load(handle)
        if isinstance(payload, dict) and payload.get("type") == "FeatureCollection":
            return parse_geojson_features(payload)
        if isinstance(payload, dict):
            payload = payload.get("records") or payload.get("data") or []
        if not isinstance(payload, list):
            raise ValueError("JSON file must contain a list of record objects.")
        return [row for row in payload if isinstance(row, dict)]

    if source_type == "csv":
        with file_path.open("r", encoding="utf-8-sig", newline="") as handle:
            reader = csv.DictReader(handle)
            return [dict(row) for row in reader]

    raise ValueError(f"Unsupported source type: {source_type}")


def clean_and_normalize_records(
    raw_records: list[dict[str, Any]],
    default_source: str = "external:pipeline",
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """
    Clean fields, enforce canonical types, classify records, deduplicate by
    deterministic SHA-256 fingerprint, and stamp UTC `ingested_at`.
    """
    ingested_utc = datetime.now(timezone.utc).isoformat()
    seen_hashes: set[str] = set()
    cleaned: list[dict[str, Any]] = []
    empty_removed = 0
    duplicates_removed = 0

    for raw in raw_records:
        if not isinstance(raw, dict) or not raw:
            empty_removed += 1
            continue

        title = _clean_text(
            raw.get("title") or raw.get("name") or raw.get("subject") or raw.get("event"),
            max_len=200,
        )
        raw_entity = _clean_text(
            raw.get("entity_name")
            or raw.get("entity")
            or raw.get("account")
            or raw.get("customer")
            or "",
            max_len=150,
        )
        entity_name = raw_entity or "Unassigned"
        source = _clean_text(raw.get("source") or default_source, max_len=100)
        category = _clean_text(raw.get("category") or raw.get("type") or "general", max_len=60).lower()
        metric_value = _parse_numeric(
            raw.get("metric_value")
            if raw.get("metric_value") is not None
            else raw.get("amount", raw.get("value", raw.get("score")))
        )

        if not title or metric_value is None:
            empty_removed += 1
            continue

        currency_or_unit = (
            _clean_text(raw.get("currency_or_unit") or raw.get("unit") or raw.get("currency") or "USD", 24).upper()
            or "USD"
        )
        geo_coordinates = _normalize_coordinates(raw)

        raw_status = _clean_text(raw.get("status"), 32).lower()
        was_reformatted = isinstance(
            raw.get("amount", raw.get("metric_value")), str
        ) or not raw_entity

        if raw_status in ALLOWED_STATUSES:
            status = raw_status
            reason = _clean_text(raw.get("classification_reason"), 300) or f"Explicit status: {status}"
        elif metric_value < 0:
            status = "flagged"
            reason = "Negative metric value detected; flagged for verification."
        elif not raw_entity:
            status = "flagged"
            reason = "Missing entity identifier; assigned fallback and flagged."
        elif was_reformatted:
            status = "normalized"
            reason = "Standardized string/unit formatting into canonical schema."
        else:
            status = "validated"
            reason = "Complete fields with consistent source and numeric type."

        confidence_level = "low" if status == "flagged" else ("medium" if status == "normalized" else "high")

        content_hash = _compute_content_hash(
            source=source,
            title=title,
            entity_name=entity_name,
            metric_value=metric_value,
            currency_or_unit=currency_or_unit,
        )

        if content_hash in seen_hashes:
            duplicates_removed += 1
            continue
        seen_hashes.add(content_hash)

        raw_id = _clean_text(raw.get("record_id") or raw.get("id"), 64)
        safe_id = re.sub(r"[^a-zA-Z0-9_\-]", "-", raw_id) if raw_id else f"rec-{content_hash[:16]}"

        norm_url = _normalize_url(raw.get("url") or raw.get("source_url") or raw.get("link"))
        base_notes = _clean_text(raw.get("raw_notes") or raw.get("notes") or "", 1000)
        combined_notes = (
            _clean_text(f"{base_notes} | {norm_url}" if base_notes else norm_url, 1000)
            if norm_url and norm_url not in base_notes
            else base_notes
        )

        cleaned.append(
            {
                "record_id": safe_id,
                "source": source,
                "category": category,
                "title": title,
                "entity_name": entity_name,
                "metric_value": metric_value,
                "currency_or_unit": currency_or_unit,
                "status": status,
                "confidence_level": confidence_level,
                "classification_reason": reason,
                "geo_coordinates": geo_coordinates,
                "content_hash": content_hash,
                "ingested_at": _normalize_timestamp(raw.get("ingested_at"))
                if raw.get("ingested_at")
                else ingested_utc,
                "raw_notes": combined_notes,
            }
        )

    stats = {
        "raw_count": len(raw_records),
        "cleaned_count": len(cleaned),
        "empty_removed": empty_removed,
        "duplicates_removed": duplicates_removed,
    }
    return cleaned, stats


def insert_records_to_db(
    records: list[dict[str, Any]],
    config: PipelineConfig,
) -> dict[str, Any]:
    """
    Persist cleaned records into `intelligence-core` -> `records`.
    """
    if not records:
        return {"backend": "none", "upserted": 0, "modified": 0, "matched": 0}

    if config.mongodb_uri:
        if MongoClient is None or UpdateOne is None:
            raise RuntimeError("pymongo is required when MONGODB_URI is set.")

        client = MongoClient(config.mongodb_uri, serverSelectionTimeoutMS=config.request_timeout_sec * 1000)
        try:
            db = client[config.database_name]
            collection = db[config.collection_name]

            operations = [
                UpdateOne(
                    {"content_hash": rec["content_hash"]},
                    {"$set": rec, "$setOnInsert": {"created_at_utc": rec["ingested_at"]}},
                    upsert=True,
                )
                for rec in records
            ]
            result = collection.bulk_write(operations, ordered=False)
            return {
                "backend": "mongodb_wire_protocol",
                "database": config.database_name,
                "collection": config.collection_name,
                "upserted": result.upserted_count,
                "modified": result.modified_count,
                "matched": result.matched_count,
            }
        except PyMongoError as exc:
            logger.error("MongoDB wire protocol write failed: %s", exc)
            raise
        finally:
            client.close()

    if config.gcp_project_id or os.getenv("GOOGLE_APPLICATION_CREDENTIALS"):
        if gcp_firestore is None:
            raise RuntimeError("google-cloud-firestore is required for Native mode writes.")

        fs_client = gcp_firestore.Client(
            project=config.gcp_project_id,
            database=config.database_name,
        )
        batch = fs_client.batch()
        collection_ref = fs_client.collection(config.collection_name)

        for rec in records:
            doc_ref = collection_ref.document(rec["content_hash"][:24])
            batch.set(doc_ref, rec, merge=True)

        batch.commit()
        return {
            "backend": "firestore_native",
            "database": config.database_name,
            "collection": config.collection_name,
            "upserted": len(records),
            "modified": 0,
            "matched": 0,
        }

    raise EnvironmentError(
        "Missing database credentials. Set MONGODB_URI (MongoDB wire protocol) "
        "or FIRESTORE_PROJECT_ID / GOOGLE_APPLICATION_CREDENTIALS in environment variables."
    )


def run_pipeline(
    source_type: Literal["api", "json", "csv", "geojson", "kml", "excel"],
    source_location: str,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Execute end-to-end Nexus ingestion pipeline."""
    config = PipelineConfig.from_env()
    logger.info("Fetching records from %s (%s)", source_type, source_location)
    raw_records = fetch_external_data(
        source_type=source_type,
        source_location=source_location,
        timeout_sec=config.request_timeout_sec,
    )

    cleaned_records, stats = clean_and_normalize_records(
        raw_records,
        default_source=f"{source_type}:{Path(source_location).name}"
        if source_type != "api"
        else f"api:{urlparse(source_location).netloc}",
    )
    logger.info(
        "Cleaning complete | raw=%d cleaned=%d empty_removed=%d duplicates_removed=%d",
        stats["raw_count"],
        stats["cleaned_count"],
        stats["empty_removed"],
        stats["duplicates_removed"],
    )

    if dry_run:
        return {"dry_run": True, "stats": stats, "preview": cleaned_records[:5]}

    write_summary = insert_records_to_db(cleaned_records, config)
    logger.info("Persistence complete | %s", write_summary)
    return {"dry_run": False, "stats": stats, "write_summary": write_summary}


def main() -> None:
    parser = argparse.ArgumentParser(description="Nexus Data Ingestion & Cleaning Pipeline")
    parser.add_argument("--source", choices=["api", "json", "csv", "geojson", "kml", "excel"], required=True)
    parser.add_argument("--path", required=True, help="API URL or path to data file")
    parser.add_argument("--dry-run", action="store_true", help="Clean without writing to DB")
    args = parser.parse_args()

    summary = run_pipeline(args.source, args.path, dry_run=args.dry_run)
    print(json.dumps(summary, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
