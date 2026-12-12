import { EventEmitter } from 'events';

export type BrainEventType =
  | 'request.received'
  | 'question.analyzed'
  | 'tokenizer.started'
  | 'tokenizer.completed'
  | 'embedding.started'
  | 'embedding.completed'
  | 'transformer.layer.started'
  | 'rmsnorm.completed'
  | 'attention.started'
  | 'attention.completed'
  | 'feed_forward.started'
  | 'feed_forward.completed'
  | 'residual.completed'
  | 'transformer.layer.completed'
  | 'lm_head.completed'
  | 'sampling.completed'
  | 'detokenization.completed'
  | 'generation.started'
  | 'generation.completed'
  | 'memory.retrieval_started'
  | 'database.read_completed'
  | 'retrieval.started'
  | 'retrieval.completed'
  | 'web_research.started'
  | 'web_research.completed'
  | 'source.verified'
  | 'verification.started'
  | 'citations.verified'
  | 'verification.completed'
  | 'answer.validated'
  | 'database.write_completed'
  | 'memory.saved'
  | 'request.failed'
  | 'training.step.completed'
  | 'checkpoint.saved'
  | 'evaluation.completed';

export interface BrainEvent {
  id: string;
  seq: number;
  type: BrainEventType;
  request_id: string;
  trace_id?: string;
  span_id?: string;
  node_id?: string;
  model_version: string;
  timestamp: string;
  layer?: number;
  duration_ms?: number;
  tokens_processed?: number;
  memory_mb?: number;
  status?: 'ok' | 'running' | 'warning' | 'error';
  details?: Record<string, unknown>;
}

class BrainEventBus extends EventEmitter {
  private readonly history: BrainEvent[] = [];
  private readonly maxHistory = 600;
  private seqCounter = 0;

  public publish(
    event: Omit<BrainEvent, 'id' | 'seq' | 'timestamp'>,
  ): BrainEvent {
    this.seqCounter += 1;
    const seq = this.seqCounter;
    const fullEvent: BrainEvent = {
      id: `evt_${seq}_${Date.now().toString(36)}`,
      seq,
      timestamp: new Date().toISOString(),
      ...event,
    };
    this.history.unshift(fullEvent);
    if (this.history.length > this.maxHistory) {
      this.history.length = this.maxHistory;
    }
    this.emit('brain_event', fullEvent);
    return fullEvent;
  }

  public getEvents(requestId?: string, limitCount = 200): BrainEvent[] {
    const filtered = requestId
      ? this.history.filter((e) => e.request_id === requestId)
      : this.history;
    return filtered.slice(0, limitCount);
  }

  /**
   * Returns missed events strictly newer than sinceSeq in chronological order (oldest -> newest)
   * for zero-duplicate SSE reconnect replay.
   */
  public getEventsSince(sinceSeq: number, requestId?: string, limitCount = 200): BrainEvent[] {
    const missed = this.history
      .filter((e) => e.seq > sinceSeq && (!requestId || e.request_id === requestId))
      .slice(0, limitCount)
      .reverse();
    return missed;
  }

  public getLatestSeq(): number {
    return this.seqCounter;
  }
}

export const brainEventBus = new BrainEventBus();
