# コミュニティカレンダー

4人のコミュニティで予定を共有するカレンダー PWA（Solid.js + Vite）。GitHub Pages で配信します。

## 開発

```bash
pnpm install
pnpm -C web dev      # 開発サーバー
pnpm -r test         # テスト
pnpm -C web build    # 本番ビルド
```

ビルド・起動には環境変数 `VITE_GOOGLE_CLIENT_ID` / `VITE_RELAY_URL` / `VITE_APP_URL` が必要です（未設定だと起動時に例外）。

## GitHub Pages の設定（オーナー作業）

1. リポジトリの Settings → Pages → Source を「GitHub Actions」にする
2. Settings → Secrets and variables → Actions → Variables に次の3つを登録する
   - `VITE_GOOGLE_CLIENT_ID`: Google OAuth クライアント ID（確定するまでは仮の値でよい）
   - `VITE_RELAY_URL`: リレーサーバーの URL（確定するまでは仮の値でよい）
   - `VITE_APP_URL`: 公開 URL（`https://<ユーザー名>.github.io/community-calendar/`）

main に push すると自動でビルド・配信されます。
