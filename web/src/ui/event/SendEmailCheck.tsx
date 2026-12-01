/** 参加者に Google からメールでも知らせるか。予定の作成・変更・削除のたびに選ぶ（初期値はオフ） */
export default function SendEmailCheck(props: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label class="check ev-send-email">
      <input
        type="checkbox"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.currentTarget.checked)}
      />
      <span>参加者に Google からメールでも知らせる</span>
    </label>
  );
}
