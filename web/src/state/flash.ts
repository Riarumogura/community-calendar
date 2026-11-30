import { createSignal } from 'solid-js';

/** 別の画面に移った後で一度だけ見せる短い知らせ（例: Discord への投稿の失敗）。月表示が出して、離れるときに消す */
export const [flash, setFlash] = createSignal<string | null>(null);
