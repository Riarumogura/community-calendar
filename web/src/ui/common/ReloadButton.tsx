import './reload.css';

/** 予定を読み直すボタン（自動の定期的な読み直しはしない）。読み込み中は押せない */
export default function ReloadButton(props: { onClick: () => void; busy: boolean }) {
  return (
    <button
      type="button"
      class="reload-button"
      aria-label="予定を読み直す"
      disabled={props.busy}
      onClick={() => props.onClick()}
    >
      ↻
    </button>
  );
}
