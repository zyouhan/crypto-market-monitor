"use client";

import { useState, type MouseEvent } from "react";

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
import { RowActionsMenu } from "./RowActionsMenu";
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
  onRefresh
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

  function handleGridClick(
    event: MouseEvent<HTMLDivElement>
  ): void {
    const target = event.target as HTMLElement;

    if (
      target.closest(
        "button, input, select, textarea, a, label, [data-row-actions]"
      )
    ) {
      return;
    }

    setExpanded((value) => !value);
  }

  return (
    <article
      className={`monitor-row ${expanded ? "expanded" : ""} ${
        selected ? "selected" : ""
      }`}
    >
      <div
        className="monitor-row-grid"
        onClick={handleGridClick}
        title="点击空白处展开 / 收起详情"
      >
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
            <span
              className={`identity-tag notify-tag ${
                item.wechat_enabled === 1 ? "on" : "off"
              }`}
            >
              {item.wechat_enabled === 1 ? "微信" : "微信关"}
            </span>
            <span
              className={`identity-tag notify-tag ${
                item.sound_enabled === 1 ? "sound" : "muted"
              }`}
            >
              {item.sound_enabled === 1 ? "声音" : "静音"}
            </span>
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
          <RowActionsMenu
            actions={[
              {
                key: "refresh",
                label: item.pending ? "请求中…" : "请求刷新",
                disabled: item.pending,
                onSelect: () => onRefresh(item)
              },
              {
                key: "edit",
                label: "编辑",
                onSelect: () => onEdit(item)
              },
              {
                key: "delete",
                label: "删除",
                danger: true,
                onSelect: () => onDelete(item)
              }
            ]}
          />
        </div>
      </div>

      {expanded && (
        <div className="monitor-detail">
          <div className="detail-switches">
            <span className="detail-label">通知设置</span>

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
          </div>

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
