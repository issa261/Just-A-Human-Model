import unittest
from nexus_pipeline import (
    clean_and_normalize_records,
    parse_geojson_features,
    parse_kml_text,
)


class TestNexusPipeline(unittest.TestCase):
    def test_cleans_deduplicates_and_drops_empty(self):
        raw = [
            {
                "id": "A1",
                "title": "  Revenue Sync ",
                "entity_name": "Alpha Corp",
                "category": "Finance",
                "amount": "$1,200.50",
                "currency": "usd",
            },
            {
                "id": "A2",
                "title": "Revenue Sync",
                "entity_name": "Alpha Corp",
                "category": "finance",
                "amount": 1200.5,
                "currency": "USD",
            },
            {
                "id": "A3",
                "title": "N/A",
                "entity_name": "Missing",
                "amount": None,
            },
            {
                "id": "A4",
                "title": "Refund Spike",
                "entity_name": "Beta LLC",
                "category": "Risk",
                "amount": -45.0,
                "currency": "SAR",
            },
            {
                "id": "A5",
                "title": "Clean Telemetry",
                "entity_name": "Gamma Ops",
                "category": "Telemetry",
                "metric_value": 98.5,
                "currency_or_unit": "PCT",
            },
        ]

        cleaned, stats = clean_and_normalize_records(raw, default_source="test:unit")
        self.assertEqual(stats["raw_count"], 5)
        self.assertEqual(stats["cleaned_count"], 3)
        self.assertEqual(stats["duplicates_removed"], 1)
        self.assertEqual(stats["empty_removed"], 1)

        self.assertEqual(cleaned[0]["metric_value"], 1200.5)
        self.assertEqual(cleaned[0]["currency_or_unit"], "USD")
        self.assertEqual(cleaned[0]["status"], "normalized")
        self.assertEqual(cleaned[0]["confidence_level"], "medium")
        self.assertTrue(cleaned[0]["ingested_at"].endswith("+00:00"))

        self.assertEqual(cleaned[1]["status"], "flagged")
        self.assertEqual(cleaned[1]["confidence_level"], "low")

        self.assertEqual(cleaned[2]["status"], "validated")
        self.assertEqual(cleaned[2]["confidence_level"], "high")

    def test_geojson_and_kml_coordinate_normalization(self):
        geojson = {
            "type": "FeatureCollection",
            "features": [
                {
                    "id": "GEO-1",
                    "properties": {"title": "Riyadh Node", "entity_name": "Grid-SA", "metric_value": 42},
                    "geometry": {"type": "Point", "coordinates": [46.6753, 24.7136]},
                }
            ],
        }
        geo_rows = parse_geojson_features(geojson)
        cleaned_geo, _ = clean_and_normalize_records(geo_rows, default_source="test:geojson")
        self.assertEqual(cleaned_geo[0]["geo_coordinates"], "24.713600, 46.675300")

        kml = """<?xml version="1.0" encoding="UTF-8"?>
        <kml xmlns="http://www.opengis.net/kml/2.2">
          <Document><Placemark><name>Jeddah Hub</name><Point><coordinates>39.1925,21.4858,0</coordinates></Point></Placemark></Document>
        </kml>"""
        kml_rows = parse_kml_text(kml)
        cleaned_kml, _ = clean_and_normalize_records(kml_rows, default_source="test:kml")
        self.assertEqual(cleaned_kml[0]["geo_coordinates"], "21.485800, 39.192500")

    def test_url_normalization_and_excel_ingestion(self):
        import tempfile
        import zipfile
        from pathlib import Path
        from nexus_pipeline import parse_excel_file

        raw = [
            {
                "id": "WEB-1",
                "title": "Public Cloud Latency",
                "entity_name": "GCP Africa",
                "metric_value": 12.5,
                "currency_or_unit": "MS",
                "url": "HTTPS://Example.COM/Report/?utm_source=test&id=7",
            }
        ]
        cleaned, _ = clean_and_normalize_records(raw, default_source="web:search")
        self.assertIn("https://example.com/Report?id=7", cleaned[0]["raw_notes"])

        with tempfile.TemporaryDirectory() as tmpdir:
            xlsx_path = Path(tmpdir) / "sample.xlsx"
            sheet_xml = (
                '<?xml version="1.0" encoding="UTF-8"?>'
                '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                "<sheetData>"
                '<row r="1"><c r="A1" t="inlineStr"><is><t>title</t></is></c>'
                '<c r="B1" t="inlineStr"><is><t>entity_name</t></is></c>'
                '<c r="C1"><v>metric_value</v></c></row>'
                '<row r="2"><c r="A2" t="inlineStr"><is><t>Excel Batch</t></is></c>'
                '<c r="B2" t="inlineStr"><is><t>Delta Unit</t></is></c>'
                '<c r="C2"><v>450</v></c></row>'
                "</sheetData></worksheet>"
            )
            with zipfile.ZipFile(xlsx_path, "w") as zf:
                zf.writestr("xl/worksheets/sheet1.xml", sheet_xml)
            rows = parse_excel_file(xlsx_path)
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]["title"], "Excel Batch")
            self.assertEqual(rows[0]["entity_name"], "Delta Unit")


if __name__ == "__main__":
    unittest.main()

