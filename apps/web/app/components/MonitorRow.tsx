"use client";

import { useState } from "react";

import {
  eventTypeLabel,
  formatPrice,
  formatTime,
  isRealtimeSignal,
  signalCandleRange,
  signalEventLabel,
  signalIntervalLabel
} from "../lib/format";
import { referenceTagItems } from "../lib/reference-trends";
import { ReferenceTags } from "./ReferenceTags";
import { TruncatedText } from "./TruncatedText";
import type {
  ConditionDisplayItem,
  MonitorItem,
  MonitorSignalItem
} from "../types";

interface MonitorRowProps {
  item: MonitorItem;
  latestSignal: MonitorSignalItem | null;
  selected: boolean;
  onSelect: (id: number, selected: boolean) => void;
  onToggle: (
    id: number,
    patch: {
      enabled?: boolean;
      wechat_enabled?: boolean;
      sound_enabled?: boolean;
      desktop_notify_enabled?: boolean;
    }
  ) => void;
  onEdit: (item: MonitorItem) => void;
  onDelete: (item: MonitorItem) => void;
  onRefresh: (item: MonitorItem) => void;
  onClosePosition: (item: MonitorItem) => void;
  onTradeAction: (
    item: MonitorItem,
    action: "T_LONG" | "T_SHORT"
  ) => void;
}

interface Tag {
  label: string;
  tone: string;
}

function statusTags(item: MonitorItem): Tag[] {
  const tags: Tag[] = [];
  const seen = new Set<string>();

  function add(label: string, tone = "neutral"): void {
    if (!label || seen.has(label)) {
      return;
    }

    seen.add(label);
    tags.push({ label, tone });
  }

  if (item.pending) {
    add("请求中", "pending");
  }

  if (item.last_error) {
    add("接口异常", "bear");
  }

  for (const condition of item.conditions) {
    const display = condition.snapshot?.display ?? [];

    for (const label of ["状态", "排列", "最近交叉"]) {
      const entry = display.find(
        (itemDisplay) => itemDisplay.label === label
      );

      if (entry) {
        add(entry.value, entry.tone ?? "neutral");
      }
    }

    if (
      condition.kind === "KDJ_EXTREME" &&
      condition.snapshot?.statusText
    ) {
      add(condition.snapshot.statusText, "neutral");
    }
  }

  return tags.slice(0, 5);
}

function displayTone(
  entry: ConditionDisplayItem
): string {
  return entry.tone ?? "neutral";
}

export function MonitorRow({
  item,
  latestSignal,
  selected,
  onSelect,
  onToggle,
  onEdit,
  onDelete,
  onRefresh,
  onClosePosition,
  onTradeAction
}: MonitorRowProps) {
  const [expanded, setExpanded] = useState(false);
  const tags = statusTags(item);
  const referenceItems = referenceTagItems(
    item.snapshot?.reference_trends
  );
  const missingReferenceIntervals =
    item.reference_intervals.filter(
      (interval) =>
        !referenceItems.some(
          (reference) => reference.interval === interval
        )
    );
  const latestSignalInterval = latestSignal
    ? signalIntervalLabel(latestSignal)
    : null;
  const latestSignalConditions = latestSignal?.primary_condition
    ? item.conditions.filter(
        (condition) =>
          condition.kind === latestSignal.primary_condition
      )
    : [];
  const latestSignalIsCurrent =
    !latestSignal ||
    !latestSignal.primary_condition ||
    latestSignalConditions.length === 0 ||
    latestSignalConditions.some(
      (condition) =>
        condition.interval === latestSignalInterval
    );
  const zoneStatuses = item.conditions
    .filter((condition) => condition.kind === "MACD_DEA_ZONE")
    .map((condition) => {
      const snapshot = item.snapshot?.conditions?.find(
        (candidate) =>
          candidate.kind === "MACD_DEA_ZONE" &&
          candidate.interval === condition.interval
      );
      const text = snapshot?.statusText ?? "等待拐头";

      return {
        interval: condition.interval,
        text,
        tone: text.includes("多头")
          ? text.includes("衰竭")
            ? "warn"
            : "bull"
          : text.includes("空头")
            ? text.includes("衰竭")
              ? "warn"
              : "bear"
            : "neutral"
      };
    });

  return (
    <article
      className={`monitor-row ${expanded ? "expanded" : ""} ${
        selected ? "selected" : ""
      }`}
    >
      <div className="monitor-row-grid">
        <div className="monitor-cell monitor-select-cell">
          <input
            type="checkbox"
            aria-label={`选择 ${item.name}`}
            checked={selected}
            onChange={(event) =>
              onSelect(item.id, event.target.checked)
            }
          />
        </div>

        <div className="monitor-cell monitor-identity">
          <div className="monitor-name-line">
            <strong>{item.name}</strong>
          </div>

          <div className="monitor-meta-line">
            <span>{item.symbol}</span>
            <span>{item.interval}</span>
            {item.enabled !== 1 && (
              <span className="identity-tag bear">已停用</span>
            )}
            {item.track_stats === 1 && (
              <span className="identity-tag neutral">
                统计中
              </span>
            )}
            {item.preset_name && (
              <span className="preset-badge">
                预设 · {item.preset_name}
              </span>
            )}
            {item.source && (
              <span className="source-badge">
                {item.source === "MIXED"
                  ? "OKX + Binance"
                  : item.source}
              </span>
            )}
          </div>
        </div>

        <div className="monitor-cell monitor-condition-list">
          {item.conditions.map((condition) => (
            <div
              className="row-condition"
              key={condition.id}
            >
              <span
                className={`row-role ${condition.role}`}
              >
                {condition.role === "filter" ? "过滤" : "触发"}
              </span>
              <span className="row-condition-summary">
                {condition.summary}
              </span>
              <span className="row-interval">
                {condition.interval}
              </span>
            </div>
          ))}
        </div>

        <div className="monitor-cell monitor-price-cell">
          <strong>{formatPrice(item.last_price)}</strong>
          <span>最新价</span>
        </div>

        <div className="monitor-cell monitor-state-cell">
          {zoneStatuses.length > 0 && (
            <div className="zone-status-row">
              {zoneStatuses.map((status) => (
                <span
                  className={`zone-status-tag ${status.tone}`}
                  key={status.interval}
                >
                  {status.interval} {status.text}
                </span>
              ))}
            </div>
          )}

          {item.reference_intervals.length > 0 && (
            <div className="reference-status-row">
              {referenceItems.length > 0 && (
                <ReferenceTags items={referenceItems} />
              )}
              {missingReferenceIntervals.map((interval) => (
                <span
                  className="reference-tag empty"
                  key={interval}
                >
                  {interval} —
                </span>
              ))}
            </div>
          )}

          <div className="row-tags">
            {tags.map((tag) => (
              <span
                className={`row-tag ${tag.tone}`}
                key={tag.label}
              >
                {tag.label}
              </span>
            ))}
          </div>

          {item.last_error && (
            <div className="row-error">
              <TruncatedText
                value={item.last_error}
                maxWidth={240}
              />
            </div>
          )}
        </div>

        <div className="monitor-cell monitor-signal-cell">
          {latestSignal && latestSignalIsCurrent ? (
            <>
              <div
                className={`row-signal ${
                  latestSignal.direction === "BULL"
                    ? "bull"
                    : latestSignal.direction === "BEAR"
                      ? "bear"
                      : "neutral"
                }`}
              >
                {signalIntervalLabel(latestSignal)}{" "}
                {signalEventLabel(latestSignal)}
              </div>
              <div className="row-signal-meta">
                {formatPrice(latestSignal.price)} · 触发{" "}
                {formatTime(latestSignal.created_at)}
                {isRealtimeSignal(latestSignal.payload)
                  ? "（盘中）"
                  : ""}
              </div>
              <div className="row-signal-meta row-signal-candle">
                K线{" "}
                {signalCandleRange(latestSignal) ??
                  signalIntervalLabel(latestSignal)}
              </div>
            </>
          ) : (
            <div className="row-empty">暂无触发信号</div>
          )}
        </div>

        <div className="monitor-cell monitor-action-cell">
          <button
            type="button"
            className="button small"
            disabled={item.pending}
            onClick={() => onRefresh(item)}
          >
            {item.pending ? "请求中" : "请求"}
          </button>
          <button
            type="button"
            className="button small"
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? "收起" : "详情"}
          </button>
          <button
            type="button"
            className="button small"
            onClick={() => onEdit(item)}
          >
            编辑
          </button>
          <button
            type="button"
            className="button small danger"
            onClick={() => onDelete(item)}
          >
            删除
          </button>
        </div>
      </div>

      {expanded && (
        <div className="monitor-detail">
          <div className="detail-switches">
            <span className="detail-label">通知与控制</span>

            <label className="switch-chip">
              <input
                type="checkbox"
                checked={item.enabled === 1}
                onChange={(event) =>
                  onToggle(item.id, {
                    enabled: event.target.checked
                  })
                }
              />
              监控
            </label>

            <label className="switch-chip">
              <input
                type="checkbox"
                checked={item.wechat_enabled === 1}
                onChange={(event) =>
                  onToggle(item.id, {
                    wechat_enabled: event.target.checked
                  })
                }
              />
              微信
            </label>

            <label className="switch-chip">
              <input
                type="checkbox"
                checked={item.sound_enabled === 1}
                onChange={(event) =>
                  onToggle(item.id, {
                    sound_enabled: event.target.checked
                  })
                }
              />
              声音
            </label>

            <label className="switch-chip" title="Windows 系统通知">
              <input
                type="checkbox"
                checked={item.desktop_notify_enabled === 1}
                onChange={(event) =>
                  onToggle(item.id, {
                    desktop_notify_enabled: event.target.checked
                  })
                }
              />
              系统通知
            </label>

            <button
              type="button"
              className="button small"
              onClick={() => onTradeAction(item, "T_LONG")}
            >
              记录正T
            </button>

            <button
              type="button"
              className="button small"
              onClick={() => onTradeAction(item, "T_SHORT")}
            >
              记录反T
            </button>

            <button
              type="button"
              className="button small"
              onClick={() => onClosePosition(item)}
            >
              标记已平仓
            </button>
          </div>

          {(item.trade_actions?.length ?? 0) > 0 && (
            <div className="trade-action-history">
              <span className="detail-label">最近 T / 平仓记录</span>

              {item.trade_actions?.map((action) => (
                <div
                  className="trade-action-row"
                  key={action.id}
                >
                  <strong>
                    {action.action === "T_LONG"
                      ? "正T"
                      : action.action === "T_SHORT"
                        ? "反T"
                        : "清仓"}
                  </strong>
                  <span>{formatPrice(action.price)}</span>
                  <span>{formatTime(action.created_at)}</span>
                </div>
              ))}
            </div>
          )}

          {item.active_stop_watch && (
            <div className="stop-progress">
              <span className="detail-label">止损观察</span>
              <span>
                入场 {formatPrice(item.active_stop_watch.entry_price)}
              </span>
              <span>
                止损 {formatPrice(item.active_stop_watch.stop_price)}
              </span>
              <span className="bull">
                最高 +{item.active_stop_watch.max_favorable_r.toFixed(2)}R
              </span>
              <span className="bear">
                最大回撤 -
                {item.active_stop_watch.max_adverse_r.toFixed(2)}R
              </span>
            </div>
          )}

          <div className="detail-condition-grid">
            {item.conditions.map((condition) => (
              <div
                className={`condition-card ${condition.role}`}
                key={condition.id}
              >
                <div className="condition-card-head">
                  <span className="condition-role">
                    {condition.role === "filter"
                      ? "过滤"
                      : "触发"}
                  </span>
                  <strong>{condition.summary}</strong>
                  <span className="condition-interval">
                    {condition.interval}
                  </span>
                  {condition.snapshot?.source && (
                    <span className="source-badge">
                      {condition.snapshot.source}
                    </span>
                  )}
                </div>

                <div className="condition-status-text">
                  {condition.snapshot?.statusText ?? "等待预热"}
                </div>

                <div className="condition-values">
                  {(condition.snapshot?.display ?? []).map(
                    (display) => (
                      <div
                        className={`condition-value ${displayTone(
                          display
                        )}`}
                        key={`${condition.id}-${display.label}`}
                      >
                        <span>{display.label}</span>
                        <strong>{display.value}</strong>
                      </div>
                    )
                  )}
                </div>
              </div>
            ))}
          </div>

          {item.source_note && (
            <div className="monitor-meta">{item.source_note}</div>
          )}
        </div>
      )}
    </article>
  );
}
