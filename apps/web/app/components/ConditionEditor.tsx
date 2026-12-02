"use client";

import type {
  ConditionCatalogItem,
  ConditionField,
  ConditionKind,
  ConditionLogic,
  ConditionRole,
  PriceLevelEntry
} from "../types";

export interface ConditionDraft {
  kind: ConditionKind;
  role: ConditionRole;
  logic: ConditionLogic;
  interval: string;
  params: Record<string, unknown>;
}

interface ConditionEditorProps {
  value: ConditionDraft;
  catalog: ConditionCatalogItem[];
  intervals: string[];
  onChange: (value: ConditionDraft) => void;
  onRemove: () => void;
}

function defaultsFor(
  definition: ConditionCatalogItem
): Record<string, unknown> {
  const params: Record<string, unknown> = {};

  for (const field of definition.fields) {
    if (Array.isArray(field.defaultValue)) {
      params[field.key] = field.defaultValue.map((item) =>
        typeof item === "object" ? { ...item } : item
      );
    } else {
      params[field.key] = field.defaultValue;
    }
  }

  return params;
}

function levelEntries(
  params: Record<string, unknown>
): PriceLevelEntry[] {
  const raw = params.levels;

  if (Array.isArray(raw)) {
    const entries = raw
      .map((item) => {
        if (typeof item !== "object" || item === null) {
          return null;
        }

        const entry = item as Record<string, unknown>;
        const level = Number(entry.level ?? 0);

        if (!Number.isFinite(level) || level <= 0) {
          return null;
        }

        const direction =
          entry.direction === "up" ||
          entry.direction === "down"
            ? entry.direction
            : "both";

        return { level, direction } as PriceLevelEntry;
      })
      .filter((item): item is PriceLevelEntry => item !== null);

    if (entries.length > 0) {
      return entries;
    }
  }

  // 兼容旧参数 { level, direction }
  const legacyLevel = Number(params.level);

  if (Number.isFinite(legacyLevel) && legacyLevel > 0) {
    const legacyDirection =
      params.direction === "up" ||
      params.direction === "down"
        ? params.direction
        : "both";

    return [{ level: legacyLevel, direction: legacyDirection }];
  }

  return [{ level: 100, direction: "both" }];
}

function fieldValue(
  value: Record<string, unknown>,
  field: ConditionField
): string | number | boolean | string[] {
  const current = value[field.key];

  if (field.type === "boolean") {
    return current !== false;
  }

  if (field.type === "number") {
    return typeof current === "number"
      ? current
      : Number(field.defaultValue);
  }

  if (field.type === "multiselect") {
    if (Array.isArray(current)) {
      return current.filter(
        (item): item is string => typeof item === "string"
      );
    }

    return Array.isArray(field.defaultValue)
      ? field.defaultValue.filter(
          (item): item is string => typeof item === "string"
        )
      : [];
  }

  return String(current ?? field.defaultValue);
}

export function ConditionEditor({
  value,
  catalog,
  intervals,
  onChange,
  onRemove
}: ConditionEditorProps) {
  const definition = catalog.find(
    (item) => item.kind === value.kind
  );

  if (!definition) {
    return null;
  }

  const parameterFields = definition.fields.filter(
    (field) =>
      field.type !== "boolean" &&
      field.type !== "multiselect" &&
      field.type !== "levels"
  );
  const booleanFields = definition.fields.filter(
    (field) => field.type === "boolean"
  );
  const multiFields = definition.fields.filter(
    (field) => field.type === "multiselect"
  );
  const levelFields = definition.fields.filter(
    (field) => field.type === "levels"
  );

  function updateParams(
    key: string,
    next:
      | string
      | number
      | boolean
      | string[]
      | PriceLevelEntry[]
  ): void {
    onChange({
      ...value,
      params: { ...value.params, [key]: next }
    });
  }

  return (
    <div className="strategy-block condition-editor">
      <div className="condition-card-head editor-head">
        <span className={`row-role ${value.role}`}>
          {value.role === "filter" ? "过滤条件" : "触发条件"}
        </span>

        <select
          className="logic-inline"
          value={value.logic}
          onChange={(event) =>
            onChange({
              ...value,
              logic: event.target.value as ConditionLogic
            })
          }
        >
          <option value="AND">与</option>
          <option value="OR">或</option>
          <option value="NOT">非</option>
        </select>

        <strong>{definition.label}</strong>

        <select
          className="interval-inline"
          value={value.interval}
          onChange={(event) =>
            onChange({
              ...value,
              interval: event.target.value
            })
          }
        >
          {intervals.map((interval) => (
            <option key={interval} value={interval}>
              {interval}
            </option>
          ))}
        </select>

        <button
          type="button"
          className="button small danger editor-remove"
          onClick={onRemove}
        >
          删除
        </button>
      </div>

      <div className="strategy-desc condition-editor-desc">
        {definition.description}
      </div>

      <div className="form-grid three">
        {parameterFields.map((field) => (
          <div className="form-field" key={field.key}>
            <label>{field.label}</label>

            {field.type === "select" ? (
              <select
                value={String(fieldValue(value.params, field))}
                onChange={(event) =>
                  updateParams(field.key, event.target.value)
                }
              >
                {(field.options ?? []).map((option) => (
                  <option
                    key={option.value}
                    value={option.value}
                  >
                    {option.label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="number"
                min={field.min}
                max={field.max}
                step={field.step}
                value={Number(fieldValue(value.params, field))}
                onChange={(event) =>
                  updateParams(
                    field.key,
                    Number(event.target.value)
                  )
                }
              />
            )}

            {field.help && (
              <div className="field-help">{field.help}</div>
            )}
          </div>
        ))}
      </div>

      {levelFields.map((field) => {
        const entries = levelEntries(value.params);

        function updateEntries(next: PriceLevelEntry[]): void {
          updateParams(field.key, next);
        }

        return (
          <div className="condition-levels" key={field.key}>
            <div className="direction-row-label">
              {field.label}
            </div>

            {entries.map((entry, index) => (
              <div
                className="condition-level-row"
                key={`${field.key}-${index}`}
              >
                <input
                  type="number"
                  min={field.min}
                  step="any"
                  value={entry.level}
                  onChange={(event) => {
                    const next = entries.map((item, itemIndex) =>
                      itemIndex === index
                        ? {
                            ...item,
                            level: Number(event.target.value)
                          }
                        : item
                    );

                    updateEntries(next);
                  }}
                />

                <select
                  value={entry.direction}
                  onChange={(event) => {
                    const next = entries.map((item, itemIndex) =>
                      itemIndex === index
                        ? {
                            ...item,
                            direction: event.target
                              .value as PriceLevelEntry["direction"]
                          }
                        : item
                    );

                    updateEntries(next);
                  }}
                >
                  <option value="up">向上触及</option>
                  <option value="down">向下触及</option>
                  <option value="both">上下均可</option>
                </select>

                <button
                  type="button"
                  className="button small danger"
                  disabled={entries.length <= 1}
                  onClick={() =>
                    updateEntries(
                      entries.filter(
                        (_, itemIndex) => itemIndex !== index
                      )
                    )
                  }
                >
                  删除
                </button>
              </div>
            ))}

            <button
              type="button"
              className="button small"
              disabled={entries.length >= 20}
              onClick={() =>
                updateEntries([
                  ...entries,
                  {
                    level:
                      entries[entries.length - 1]?.level ?? 100,
                    direction: "both"
                  }
                ])
              }
            >
              添加价位
            </button>

            {field.help && (
              <div className="field-help">{field.help}</div>
            )}
          </div>
        );
      })}

      {multiFields.map((field) => {
        const selected = fieldValue(value.params, field);
        const values = Array.isArray(selected) ? selected : [];

        return (
          <div className="condition-multiselect" key={field.key}>
            <div className="direction-row-label">{field.label}</div>
            <div className="condition-multiselect-options">
              {(field.options ?? []).map((option) => (
                <label
                  className="condition-multiselect-option"
                  key={option.value}
                >
                  <input
                    type="checkbox"
                    checked={values.includes(option.value)}
                    onChange={(event) => {
                      const next = event.target.checked
                        ? [...values, option.value]
                        : values.filter(
                            (item) => item !== option.value
                          );
                      updateParams(field.key, next);
                    }}
                  />
                  <span>{option.label}</span>
                </label>
              ))}
            </div>
            {field.help && (
              <div className="field-help">{field.help}</div>
            )}
          </div>
        );
      })}

      {booleanFields.length > 0 && (
        <div className="condition-boolean-row">
          <span className="direction-row-label">
            {booleanFields[0]?.key === "direction"
              ? "方向"
              : "选项"}
          </span>

          {booleanFields.map((field) => (
            <label className="toggle-chip" key={field.key}>
              <input
                type="checkbox"
                checked={Boolean(
                  fieldValue(value.params, field)
                )}
                onChange={(event) =>
                  updateParams(
                    field.key,
                    event.target.checked
                  )
                }
              />
              <span className="toggle-track">
                <span className="toggle-thumb" />
              </span>
              <span>{field.label}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

export function defaultConditionLogic(
  role: ConditionRole
): ConditionLogic {
  return role === "filter" ? "AND" : "OR";
}

export function createDefaultCondition(
  definition: ConditionCatalogItem,
  interval: string,
  role: ConditionRole = "trigger"
): ConditionDraft {
  return {
    kind: definition.kind,
    role,
    logic: defaultConditionLogic(role),
    interval,
    params: defaultsFor(definition)
  };
}
