# 中継サーバーの VM 構築手順（OCI Always Free A1）

対象: `relay/`（Node.js 22 + Fastify）を Oracle Cloud の A1 VM に置き、Caddy で HTTPS 公開する。
このリポジトリは公開なので、実際の IP・メール・Client ID・Webhook URL は書かない。`<...>` は自分の値に置き換える。

## 0. 前提

- OCI コンソールにログインできる（リージョン `ap-tokyo-1`）
- SSH 鍵ペアがある（公開鍵 `~/.ssh/<KEY>.pub` を VM 作成時に登録する）
- Google OAuth の Client ID とオーナーの Gmail アドレスが手元にある
- Discord Webhook URL（任意。後から追加可）
- このリポジトリを Mac にクローン済みで `pnpm install` 済み

## 1. 予約IPとVMの作成（コンソール）

1. 「ネットワーキング > IPアドレス > 予約済みパブリックIP」で予約IPを作成（名前は任意）。表示された IP を `<RESERVED_IP>` とする
2. 「コンピュート > インスタンス > インスタンスの作成」
   - シェイプ: `VM.Standard.A1.Flex`、1 OCPU / 6GB メモリ
   - イメージ: Ubuntu 24.04（aarch64）
   - SSH 公開鍵を登録
   - ブート・ボリューム: 既定でよい
3. `Out of host capacity` で失敗したら、時間をおいて（数分〜数時間、時間帯も変えて）再試行する。別の可用性ドメインがあれば切り替える
4. 作成後、インスタンスの「アタッチされたVNIC > IPv4アドレス」で、一時IPを外して予約IPを割り当てる
5. `<IP-HYPHEN>` を決める: `<RESERVED_IP>` のドットをハイフンにしたもの（例: `1.2.3.4` → `1-2-3-4`）。公開ホスト名は `<IP-HYPHEN>.sslip.io`

## 2. セキュリティリストと iptables

### OCI 側
VCN のセキュリティリスト（またはネットワーク・セキュリティ・グループ）の受信ルールに追加する（22 は既存のまま）。

| ソース | プロトコル | 宛先ポート |
|---|---|---|
| 0.0.0.0/0 | TCP | 80 |
| 0.0.0.0/0 | TCP | 443 |

### VM 内（Ubuntu の OCI イメージは iptables で塞いでいる）
```bash
ssh -i ~/.ssh/<KEY> ubuntu@<RESERVED_IP>
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo apt-get update && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y iptables-persistent netfilter-persistent
sudo netfilter-persistent save
sudo iptables -L INPUT -n --line-numbers   # 80/443 が REJECT より前にあること
```

## 3. パッケージ・Node.js 22・Caddy

```bash
sudo apt-get update && sudo apt-get upgrade -y
sudo apt-get install -y curl rsync ca-certificates gnupg python3

# Node.js 22（NodeSource, arm64）
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs
node -v   # v22.x

# Caddy（公式 apt リポジトリ）
sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update && sudo apt-get install -y caddy
```

## 4. ユーザーとディレクトリ

```bash
sudo useradd --system --home-dir /var/lib/community-calendar --shell /usr/sbin/nologin ccrelay
sudo install -d -o ccrelay -g ccrelay -m 700 /var/lib/community-calendar
sudo install -d -o root -g root -m 755 /opt/community-calendar/relay
sudo install -d -o root -g ccrelay -m 750 /etc/community-calendar
```

## 5. 中継のビルドと配置

Mac で（リポジトリのルート）。本番依存だけを `/tmp/relay-deploy` に書き出す。
```bash
pnpm -C relay build
rm -rf /tmp/relay-deploy
pnpm --filter @community-calendar/relay deploy --prod /tmp/relay-deploy
```
配置前に、dist と依存が揃っているか確認する（ここで失敗したら送らない）。
```bash
ls /tmp/relay-deploy/dist/server.js /tmp/relay-deploy/node_modules/google-auth-library
(cd /tmp/relay-deploy && node -e "import('google-auth-library').then(()=>console.log('ok'))")
(cd /tmp/relay-deploy && node dist/server.js)   # "Missing required environment variables: ..." だけが出れば正常
```
依存は純 JS（ネイティブモジュールなし）なので、Mac で作った `node_modules` をそのまま Linux arm64 で使える。`src/` `test/` はルート直下のものだけ送らない（除外は `/src` のように先頭を `/` で固定する。固定しないと `node_modules` 内の依存コード、例えば google-auth-library の `build/src/` まで消えて起動に失敗する）。
**注意: `rsync --delete` は宛先の余計なファイルを削除する破壊的な操作。** 消えるのは `/tmp/relay-stage/` と `/opt/community-calendar/relay/` の中身だけで、`/var/lib/community-calendar`（データ）や `/etc/community-calendar`（設定）には一切触れない。宛先パスを打ち間違えないこと。
```bash
rsync -a --delete --exclude /src --exclude /test --exclude /tsconfig.json \
  -e "ssh -i ~/.ssh/<KEY>" /tmp/relay-deploy/ ubuntu@<RESERVED_IP>:/tmp/relay-stage/
ssh -i ~/.ssh/<KEY> ubuntu@<RESERVED_IP> \
  'sudo rsync -a --delete /tmp/relay-stage/ /opt/community-calendar/relay/ && sudo chown -R root:root /opt/community-calendar/relay'
```

## 6. 環境変数ファイル

```bash
# Mac から雛形を送る
scp -i ~/.ssh/<KEY> relay/deploy/relay.env.example ubuntu@<RESERVED_IP>:/tmp/relay.env
# VM で
sudo install -o root -g ccrelay -m 640 /tmp/relay.env /etc/community-calendar/relay.env
rm /tmp/relay.env
sudo nano /etc/community-calendar/relay.env
```
埋める値: `GOOGLE_CLIENT_ID` `OWNER_EMAIL`（`<OWNER_GMAIL>`）。`DISCORD_WEBHOOK_URL` は**オーナーがここでだけ書く**（他へ貼らない）。`ALLOWED_ORIGIN` / `APP_URL` / `DATA_DIR` は雛形の値のままでよい。
権限は `root:ccrelay` の 640（他ユーザーは読めない）。systemd は `EnvironmentFile` を root として読むので、サービスユーザー `ccrelay` に読み取り権がなくても動く。

## 7. systemd と Caddy の起動

```bash
# Mac からユニットを送る
scp -i ~/.ssh/<KEY> relay/deploy/community-calendar-relay.service relay/deploy/memory-ballast.service \
  relay/deploy/keepalive.cron relay/deploy/Caddyfile ubuntu@<RESERVED_IP>:/tmp/
# VM で
sudo install -m 644 /tmp/community-calendar-relay.service /etc/systemd/system/
sudo install -m 644 /tmp/memory-ballast.service /etc/systemd/system/
sudo install -m 644 /tmp/keepalive.cron /etc/cron.d/community-calendar-keepalive
sudo sed 's/<IP-HYPHEN>/<実際のIP-HYPHEN>/' /tmp/Caddyfile | sudo tee /etc/caddy/Caddyfile >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now community-calendar-relay memory-ballast
sudo systemctl reload caddy || sudo systemctl restart caddy
systemctl status community-calendar-relay --no-pager
curl -sS http://127.0.0.1:8787/healthz   # {"ok":true}
```

### アイドル回収対策（重要）
OCI は Always Free のインスタンスが 7 日間ずっと、CPU の 95 パーセンタイル < 20%、ネットワーク < 20%、（A1 は）メモリ < 20% のすべてを満たすと回収しうる。
`keepalive.cron`（healthz を叩くだけ）では CPU もメモリも上がらないので**対策の本体ではない**。実質の対策は `memory-ballast.service` で、約 1.5GiB（6GB の約 25%）を常駐させてメモリ条件を外す。

確認方法:
```bash
free -m                                   # used が 1.5GB 超あること
systemctl status memory-ballast --no-pager
```
OCI コンソールの「インスタンス > メトリクス」で `MemoryUtilization` が 20% 超であることも確認する（反映に数分かかる）。

## 8. 公開の確認

```bash
curl -sS https://<IP-HYPHEN>.sslip.io/healthz        # {"ok":true}
curl -v https://<IP-HYPHEN>.sslip.io/healthz 2>&1 | grep -i issuer   # Let's Encrypt
```
証明書が取れないときは `sudo journalctl -u caddy -n 50`（80/443 の開放漏れが多い）。

## 9. 画面側の切り替え

GitHub の Settings > Secrets and variables > Actions > Variables で次を設定する。
- `VITE_RELAY_URL` = `https://<IP-HYPHEN>.sslip.io`
- `VITE_APP_URL` = `https://riarumogura.github.io/community-calendar/`

その後 Actions の Pages デプロイを再実行する。

## 10. 中継の更新

コード変更後は 5 の手順（build → deploy → rsync）をやり直し、VM で再起動する。
```bash
ssh -i ~/.ssh/<KEY> ubuntu@<RESERVED_IP> 'sudo systemctl restart community-calendar-relay'
```
設定の更新は `/etc/community-calendar/relay.env` を編集して同じく再起動。データは `/var/lib/community-calendar`（バックアップするならここ）。

## 11. 記録の置き場所

VM 名・予約IP・sslip のホスト名は秘書のメモ（`.company/secretary/notes/YYYY-MM-DD-decisions.md`）に書く。**公開リポジトリには書かない。**
