"use client";

import { useState } from "react";

import {
  prepareDesktopNotifications,
  showTestNotification,
  type DesktopNotifySettings
} from "../lib/desktop-notify";
import {
  playSignalSound,
  unlockAudio,
  type SoundAlertSettings,
  type SoundSignalKind
} from "../lib/sound";

interface SoundSettingsProps {
  value: SoundAlertSettings;
  onChange: (value: SoundAlertSettings) => void;
  notifyValue: DesktopNotifySettings;
  onNotifyChange: (value: DesktopNotifySettings) => void;
}

interface NotifyStatus {
  tone: "ok" | "error";
  text: string;
}

const SOUND_TYPES: Array<{
  key: keyof Pick<
    SoundAlertSettings,
    | "entryLong"
    | "entryShort"
    | "golden"
    | "death"
    | "volume"
    | "level"
  >;
  kind: SoundSignalKind;
  label: string;
  description: string;
}> = [
  {
    key: "entryLong",
    kind: "entry-long",
    label: "做多入场",
    description: "上行动机音"
  },
  {
    key: "entryShort",
    kind: "entry-short",
    label: "做空入场",
    description: "下行动机音"
  },
  {
    key: "golden",
    kind: "golden",
    label: "金叉",
    description: "高亮交叉音"
  },
  {
    key: "death",
    kind: "death",
    label: "死叉",
    description: "低沉交叉音"
  },
  {
    key: "volume",
    kind: "volume",
    label: "放量",
    description: "连续量能音"
  },
  {
    key: "level",
    kind: "level",
    label: "到价",
    description: "价位提示音"
  }
];

export function SoundSettings({
  value,
  onChange,
  notifyValue,
  onNotifyChange
}: SoundSettingsProps) {
  const [notifyStatus, setNotifyStatus] =
    useState<NotifyStatus | null>(null);

  function update(
    patch: Partial<SoundAlertSettings>
  ): void {
    onChange({ ...value, ...patch });
  }

  function handleMasterChange(checked: boolean): void {
    if (checked) {
      unlockAudio();
    }

    const next: SoundAlertSettings = {
      ...value,
      enabled: checked
    };

    if (
      checked &&
      !value.entryLong &&
      !value.entryShort &&
      !value.golden &&
      !value.death &&
      !value.volume &&
      !value.level
    ) {
      next.entryLong = true;
      next.entryShort = true;
      next.golden = true;
      next.death = true;
      next.volume = true;
      next.level = true;
    }

    onChange(next);
  }

  function preview(kind: SoundSignalKind): void {
    unlockAudio();
    playSignalSound(kind);
  }

  async function handleNotifyChange(
    checked: boolean
  ): Promise<void> {
    if (!checked) {
      onNotifyChange({ enabled: false });
      setNotifyStatus(null);
      return;
    }

    setNotifyStatus(null);

    const result = await prepareDesktopNotifications();

    if (!result.ok) {
      onNotifyChange({ enabled: false });
      setNotifyStatus({
        tone: "error",
        text: result.message ?? "系统通知开启失败"
      });
      return;
    }

    onNotifyChange({ enabled: true });
    showTestNotification();
    setNotifyStatus({
      tone: "ok",
      text: "已开启，测试通知已发送"
    });
  }

  function handleNotifyTest(): void {
    showTestNotification();
    setNotifyStatus({ tone: "ok", text: "测试通知已发送" });
  }

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <div className="panel-title">本机提醒设置</div>
          <div className="panel-subtitle">
            声音提示与 Windows 系统通知
          </div>
        </div>

        <span
          className={`sound-state ${
            value.enabled ? "on" : ""
          }`}
        >
          {value.enabled ? "声音已开启" : "声音已关闭"}
        </span>
      </div>

      <div className="sound-controls-row">
        <label className="toggle-chip">
          <input
            type="checkbox"
            checked={value.enabled}
            onChange={(event) =>
              handleMasterChange(event.target.checked)
            }
          />
          <span className="toggle-track">
            <span className="toggle-thumb" />
          </span>
          <span>启用声音提醒</span>
        </label>

        <div className="sound-type-strip">
          {SOUND_TYPES.map((type) => (
            <div className="sound-type-item" key={type.key}>
              <label
                className={`toggle-chip ${
                  value.enabled ? "" : "disabled"
                }`}
                title={type.description}
              >
                <input
                  type="checkbox"
                  checked={value[type.key]}
                  disabled={!value.enabled}
                  onChange={(event) =>
                    update({
                      [type.key]: event.target.checked
                    })
                  }
                />
                <span className="toggle-track">
                  <span className="toggle-thumb" />
                </span>
                <span>{type.label}</span>
              </label>

              <button
                type="button"
                className="icon-button sound-preview-icon"
                aria-label={`试听${type.label}`}
                title={`试听${type.label}`}
                onClick={() => preview(type.kind)}
              >
                <svg
                  viewBox="0 0 24 24"
                  width="14"
                  height="14"
                  aria-hidden="true"
                >
                  <path
                    d="M4 9v6h4l5 4V5L8 9H4z"
                    fill="currentColor"
                  />
                  <path
                    d="M16 8.5a5 5 0 010 7M18.5 6a8.5 8.5 0 010 12"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="notify-controls">
        <label className="toggle-chip">
          <input
            type="checkbox"
            checked={notifyValue.enabled}
            onChange={(event) =>
              void handleNotifyChange(event.target.checked)
            }
          />
          <span className="toggle-track">
            <span className="toggle-thumb" />
          </span>
          <span>Windows 系统通知</span>
        </label>

        <button
          type="button"
          className="notify-test"
          disabled={!notifyValue.enabled}
          onClick={handleNotifyTest}
        >
          发送测试通知
        </button>

        {notifyStatus ? (
          <span className={`notify-status ${notifyStatus.tone}`}>
            {notifyStatus.text}
          </span>
        ) : null}
      </div>

      <div className="panel-subtitle sound-hint">
        保持本页标签打开即可在后台响铃；完全关闭页面后无法播放。浏览器限制自动播放，首次使用请点击“试听”或开关解锁声音。
        系统通知在这里只是总开关，还需在具体监控项的「系统通知」开关里开启；通知走 Windows
        通知中心，受系统“专注助手/勿扰模式”影响。系统通知成功发出时，站内右上角弹窗不再重复显示；发出失败才回退到站内提示。关闭窗口后两种提醒都不再触发。
      </div>
    </section>
  );
}
