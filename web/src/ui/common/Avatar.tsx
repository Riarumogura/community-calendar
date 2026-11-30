import { createSignal, Show } from 'solid-js';

/** メンバーの写真。無い・読めないときは名前の1文字目をメンバーの色で表示する */
export default function Avatar(props: { name: string; color: string; pictureUrl?: string; size?: number }) {
  const [failed, setFailed] = createSignal(false);
  const size = () => `${props.size ?? 28}px`;
  const box = () => ({
    width: size(),
    height: size(),
    'border-radius': '50%',
    'flex-shrink': '0',
  });
  return (
    <Show
      when={props.pictureUrl && !failed()}
      fallback={
        <span
          aria-label={props.name}
          style={{
            ...box(),
            display: 'inline-flex',
            'align-items': 'center',
            'justify-content': 'center',
            background: props.color,
            color: '#fff',
            'font-weight': 'bold',
            'font-size': `${Math.round((props.size ?? 28) * 0.5)}px`,
          }}
        >
          {Array.from(props.name)[0] ?? ''}
        </span>
      }
    >
      <img
        src={props.pictureUrl}
        alt={props.name}
        referrerpolicy="no-referrer"
        onError={() => setFailed(true)}
        style={{ ...box(), 'object-fit': 'cover' }}
      />
    </Show>
  );
}
