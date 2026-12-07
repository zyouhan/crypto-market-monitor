"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState
} from "react";

export interface RowActionItem {
  key: string;
  label: string;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
}

interface RowActionsMenuProps {
  actions: RowActionItem[];
}

interface MenuPosition {
  top: number;
  left: number;
  minWidth: number;
}

const MENU_ITEM_HEIGHT = 34;
const MENU_VERTICAL_PADDING = 6;
const MENU_MIN_WIDTH = 148;

/**
 * 列表行操作下拉菜单。
 *
 * 参考中台列表（ProTable / Arco Table）的“操作”列做法：
 * 触发按钮 + 浮层菜单，菜单使用 fixed 定位，避免被表格横向滚动容器裁切。
 */
export function RowActionsMenu({
  actions
}: RowActionsMenuProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<MenuPosition | null>(
    null
  );
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const openMenu = useCallback(() => {
    const trigger = triggerRef.current;

    if (!trigger) {
      return;
    }

    const rect = trigger.getBoundingClientRect();
    const menuHeight =
      actions.length * MENU_ITEM_HEIGHT +
      MENU_VERTICAL_PADDING * 2;
    const openUp =
      rect.bottom + menuHeight + 8 > window.innerHeight;

    setPosition({
      top: openUp
        ? Math.max(8, rect.top - menuHeight - 6)
        : rect.bottom + 6,
      left: Math.max(
        8,
        Math.min(
          rect.right - MENU_MIN_WIDTH,
          window.innerWidth - MENU_MIN_WIDTH - 8
        )
      ),
      minWidth: MENU_MIN_WIDTH
    });
    setOpen(true);
  }, [actions.length]);

  useEffect(() => {
    if (!open) {
      return;
    }

    function handlePointerDown(event: MouseEvent): void {
      const target = event.target as Node;

      if (menuRef.current?.contains(target)) {
        return;
      }

      if (triggerRef.current?.contains(target)) {
        return;
      }

      setOpen(false);
    }

    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }

    function handleViewportChange(): void {
      setOpen(false);
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleViewportChange, true);
    window.addEventListener("resize", handleViewportChange);

    return () => {
      document.removeEventListener(
        "mousedown",
        handlePointerDown
      );
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener(
        "scroll",
        handleViewportChange,
        true
      );
      window.removeEventListener(
        "resize",
        handleViewportChange
      );
    };
  }, [open]);

  return (
    <div className="row-actions" data-row-actions>
      <button
        ref={triggerRef}
        type="button"
        className={`row-actions-trigger ${open ? "open" : ""}`}
        aria-label="更多操作"
        title="更多操作"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          if (open) {
            setOpen(false);
          } else {
            openMenu();
          }
        }}
      >
        <svg
          viewBox="0 0 16 16"
          width="15"
          height="15"
          fill="currentColor"
          aria-hidden="true"
        >
          <circle cx="3" cy="8" r="1.4" />
          <circle cx="8" cy="8" r="1.4" />
          <circle cx="13" cy="8" r="1.4" />
        </svg>
      </button>

      {open && position && (
        <div
          ref={menuRef}
          className="row-actions-menu"
          role="menu"
          style={{
            top: position.top,
            left: position.left,
            minWidth: position.minWidth
          }}
        >
          {actions.map((action) => (
            <button
              key={action.key}
              type="button"
              role="menuitem"
              className={`row-actions-item ${
                action.danger ? "danger" : ""
              }`}
              disabled={action.disabled}
              onClick={() => {
                setOpen(false);
                action.onSelect();
              }}
            >
              {action.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
