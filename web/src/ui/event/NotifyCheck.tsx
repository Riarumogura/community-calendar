export const DISCORD_LABEL = 'Discord のチャンネルにもお知らせする';
export const EMAIL_LABEL = '参加者に Google からメールでも知らせる';

/**
 * 予定の作成・変更・削除のたびに選ぶ知らせ方のチェック（Discord への投稿・Google のメール）。
 * どちらも初期値はオフで、前回の選択は覚えない
 */
export default function NotifyCheck(props: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label class="check ev-notify">
      <input
        type="checkbox"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.currentTarget.checked)}
      />
      <span>{props.label}</span>
    </label>
  );
}
