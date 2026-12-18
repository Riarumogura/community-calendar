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

## Google Cloud の設定（オーナー作業）

1. [Google Cloud Console](https://console.cloud.google.com/) で新しいプロジェクトを作成する
2. 「API とサービス」→「ライブラリ」→ Google Calendar API を検索して「有効にする」
3. 「API とサービス」→「OAuth 同意画面」を設定する
   - User Type は「外部」、公開ステータスは「テスト」のまま
   - スコープに次を追加する: `openid` `email` `profile` `https://www.googleapis.com/auth/calendar.events` `https://www.googleapis.com/auth/calendar.acls` `https://www.googleapis.com/auth/calendar.app.created` `https://www.googleapis.com/auth/calendar.calendarlist.readonly`
   - テストユーザーにメンバー全員の Gmail を追加する（メンバーを増やすときも、ログインできるようにするため先にオーナーが手作業で追加する）
4. 「認証情報」→「認証情報を作成」→「OAuth クライアント ID」→ アプリケーションの種類「ウェブ アプリケーション」
   - 承認済みの JavaScript 生成元: `https://riarumogura.github.io` と `http://localhost:5173`
   - リダイレクト URI は不要（トークンクライアントを使うため）
5. 発行されたクライアント ID を、リポジトリの Settings → Secrets and variables → Actions → Variables の `VITE_GOOGLE_CLIENT_ID` に入れ、Actions の Pages ワークフローを再実行する

注意:
- 「テスト」状態の同意画面では「Google はこのアプリを確認していません」という警告が出る。テストユーザーは「詳細」→「（アプリ名）に移動」で進めてよい
- テスト状態では、テストユーザーの同意・トークンは7日で失効する。切れたら再ログインして同意し直す

## メンバーと役割

メンバーの追加・削除・役割の変更は、アプリの設定画面（歯車 → メンバー）からオーナーまたは管理者が行います。設定ファイルの編集や SSH は不要です。ただし新しいメンバーが Google でログインできるよう、その人を Google Cloud のテストユーザーに登録する作業は、これまで通りオーナーが手作業で行います。

役割は4種類です。

- オーナー: すべての操作ができる（管理者の任命・解任を含む）
- 管理者: 予定の作成・変更・削除、コミュニティの設定、メンバーの追加・削除（メンバー⇔閲覧のみの変更）ができる。オーナー・他の管理者は変更できない
- メンバー: 予定を作れる。変更・削除できるのは、既定では自分が作った予定だけ
- 閲覧のみ: 予定を見るだけ。作成・変更・削除はできない

コミュニティの設定には2つのスイッチがあります（オーナーと管理者が切り替えられます）。

- 「メンバーも全体の予定を作れる」（既定はオン。オフならオーナーと管理者だけが作れる）
- 「メンバーが変更・削除できる予定」（既定は「自分が作った予定だけ」。切り替えると誰の予定でも可）

制限: 「自分が作った予定だけ」の制限はこのアプリの中だけで有効です。共有カレンダーに書き込める人は、Google カレンダーから直接なら他の人の予定も変更・削除できます。

## 検証ページの使い方

URL: https://riarumogura.github.io/community-calendar/spike/ （使い捨て。検証後に削除する）

各ボタンの確認内容:
- ログイン: Google ログイン（GIS トークンクライアント）の成否、付与スコープ、有効期限（JST）
- 他人のカレンダーを読む: 相手が共有してくれたカレンダーの今後30日の予定を読めるか（スコープ不足の 403 が出ないか）
- 検証用カレンダーを作る: `cc-spike` を作成し、入力した相手に writer を付与
- 招待つき予定を作る: 検証用カレンダーに相手を招待して予定を作り、相手の Google カレンダーに自動で入るか（`sendUpdates=all`）
- 自分のカレンダーを相手に共有: 自分のメインカレンダーを相手に reader で共有（本実装の共有方法の確認）
- 自分が所有するカレンダー一覧: `calendarList` で所有カレンダーが取れるか
- 検証用カレンダーを削除: `cc-spike` の後片付け

端末チェックリスト（それぞれでログインと各ボタンを試す）:
- [ ] iPhone Safari のタブ
- [ ] iPhone のホーム画面に追加した PWA
- [ ] Android Chrome のタブ
- [ ] Android のインストールした PWA
- [ ] Discord のリンクから開いた場合
