import './reload.css';

/**
 * 予定を読み直すボタン（自動の定期的な読み直しはしない）。読み込み中は押しても何もしない。
 * disabled にするとキーボードのフォーカスが外れるので aria-disabled で示す
 */
export default function ReloadButton(props: { onClick: () => void; busy: boolean }) {
  return (
    <button
      type="button"
      class="reload-button"
      aria-label="予定を読み直す"
      title="予定を読み直す"
      aria-disabled={props.busy ? 'true' : 'false'}
      onClick={() => {
        if (!props.busy) props.onClick();
      }}
    >
      ↻
    </button>
  );
}
