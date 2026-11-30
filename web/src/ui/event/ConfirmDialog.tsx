import { createUniqueId, onMount, type JSX } from 'solid-js';
import './event.css';

/** 保存・削除の前の確認。開いたら実行ボタンにフォーカスする */
export default function ConfirmDialog(props: {
  title: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: JSX.Element;
}) {
  const id = createUniqueId();
  let confirmButton!: HTMLButtonElement;
  onMount(() => confirmButton.focus());

  return (
    <div class="ev-dialog__backdrop" onClick={(e) => e.target === e.currentTarget && props.onCancel()}>
      <div
        class="ev-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        onKeyDown={(e) => e.key === 'Escape' && props.onCancel()}
      >
        <p class="ev-dialog__title" id={id}>
          {props.title}
        </p>
        {props.children}
        <div class="ev-dialog__actions">
          <button type="button" onClick={() => props.onCancel()}>
            キャンセル
          </button>
          <button
            type="button"
            ref={confirmButton}
            class={props.danger ? 'danger' : 'primary'}
            onClick={() => props.onConfirm()}
          >
            {props.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
