# 中継サーバーを既存の E2.1.Micro VM に相乗りさせる手順

対象: `relay/`（Node.js 22 + Fastify）を、すでに動いている Oracle Cloud の VM（`VM.Standard.E2.1.Micro`、x86_64、Ubuntu 24.04）に同居させ、Caddy で HTTPS 公開する。
このリポジトリは公開なので、実際の IP・メール・Client ID・Webhook URL は書かない。`<...>` は自分の値に置き換える。

> **絶対に触らないもの**
> - 8080 で動いている既存の Node サービス（systemd ユニット）とそのユニットファイル
> - システムの Node（v20）。`apt` で nodejs を入れ替えたり、NodeSource を追加したりしない
> - 既存の iptables の 8080 / 22 の許可ルール、既存の crontab
>
> 中継は専用ユーザー `ccrelay`・専用ディレクトリ・専用 Node（`/opt/node22`）・ポート 8787 だけを使う。

## 0. 前提

- VM はすでにある。公開 IP を `<VM_PUBLIC_IP>` とする。
- OCI コンソールのセキュリティリスト（受信）に TCP **80** と **443**（ソース 0.0.0.0/0）をオーナーが追加する。現状は 22 と 8080 だけ。
- SSH 鍵があり `ssh -i ~/.ssh/<KEY> ubuntu@<VM_PUBLIC_IP>` で入れる。
- Google OAuth の Client ID とオーナーの Gmail（`<OWNER_GMAIL>`）が手元にある。Discord Webhook URL は任意（後から追加可）。
- リポジトリを Mac にクローン済みで `pnpm install` 済み。
- ホスト名は VM の IP のドットをハイフンにしたもの: `<IP-HYPHEN>`（例: `1.2.3.4` → `1-2-3-4`）。公開ホスト名は `<IP-HYPHEN>.sslip.io`。

### メモリについて
VM のメモリは約 954MB、空きは約 513MB でスワップなし。中継は約 60〜80MB、Caddy は約 30〜40MB なので空きに収まる。念のため中継ユニットに `MemoryMax=200M` を付けてあり、暴走しても既存サービスを巻き込まない。E2 のアイドル回収はメモリを見ないので、バラスト（メモリの常駐確保）は不要。

## 1. 現状確認（読み取りのみ）

```bash
ssh -i ~/.ssh/<KEY> ubuntu@<VM_PUBLIC_IP>
free -m
node -v                                   # システムの Node（v20）。変更しない
sudo iptables -L INPUT -n --line-numbers  # 1:8080 2:RELATED,ESTABLISHED 3:icmp 4:lo 5:ssh 6:REJECT の想定
sudo ss -ltnp | grep -E ':(80|443|8080|8787)\b'   # 8080 だけが使用中の想定
# 既存サービスのベースライン（手順 7 の後とロールバック後に同じ値になること）
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/healthz
```

## 2. iptables に 80 / 443 を追加

REJECT は 6 番目なので、その手前（位置 6）に挿入する。
```bash
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo iptables -L INPUT -n --line-numbers   # 80/443 が REJECT より前、8080 と 22 が残っていること
```
永続化。`netfilter-persistent` が入っているか確認し、なければ入れる。
```bash
dpkg -s netfilter-persistent >/dev/null 2>&1 && echo installed || {
  sudo apt-get -s install --no-upgrade iptables-persistent netfilter-persistent   # Remv / アップグレードが出たら中止
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y --no-upgrade iptables-persistent netfilter-persistent
}
```
> **警告**: `save` は**現在のルール全体**を保存する。直前の `iptables -L` で 8080 と 22 の許可が入っていることを必ず確認してから実行する。
保存前にバックアップと差分確認をする。
```bash
[ -f /etc/iptables/rules.v4 ] && sudo cp -a /etc/iptables/rules.v4 /root/rules.v4.bak-$(date +%Y%m%d%H%M)
sudo iptables-save > /tmp/rules.now
sudo diff /root/rules.v4.bak-* /tmp/rules.now   # 差分が 80/443 の ACCEPT 行だけであること（バックアップが無い初回は iptables-save の内容で 8080/22 を目視確認）
sudo netfilter-persistent save
```
元に戻すとき: `sudo iptables-restore < /root/rules.v4.bak-<日時>` のあと `sudo netfilter-persistent save`。

## 3. Node.js 22（専用、`/opt/node22`）とCaddy

**システムの Node は変えない。** 公式の linux-x64 tarball を `/opt/node22` に置き、中継だけがそれを使う。
```bash
sudo apt-get update
# ドライラン: 「Remv」や、新規でないパッケージの「Inst ... [旧版]」(アップグレード) が出たら中止
sudo apt-get -s install --no-upgrade curl rsync xz-utils ca-certificates gnupg
sudo apt-get install -y --no-upgrade curl rsync xz-utils ca-certificates gnupg
cd /tmp
curl -fsSLO https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt
F=$(grep -o 'node-v22[^ ]*-linux-x64\.tar\.xz' SHASUMS256.txt | head -1); echo "$F"
curl -fsSLO "https://nodejs.org/dist/latest-v22.x/$F"
grep " $F\$" SHASUMS256.txt | sha256sum -c -        # "OK" になること
sudo mkdir -p /opt/node22
sudo tar -xJf "$F" -C /opt/node22 --strip-components=1 --no-same-owner
sudo chown -R root:root /opt/node22
/opt/node22/bin/node -v                              # v22.x
node -v                                              # 相変わらず v20
rm -f "$F" SHASUMS256.txt
```

Caddy（公式 apt リポジトリ）。Caddy は 80/443 だけを使い、8080 や既存サービスには触れない。
```bash
sudo apt-get -s install --no-upgrade debian-keyring debian-archive-keyring apt-transport-https   # Remv / アップグレードが出たら中止
sudo apt-get install -y --no-upgrade debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update
sudo apt-get -s install --no-upgrade caddy      # Remv / 既存パッケージのアップグレードが出たら中止
sudo apt-get install -y --no-upgrade caddy
```
`apt-get upgrade` は実行しない。`install` には必ず `--no-upgrade` を付け、ドライランで既存パッケージの変更が出ないことを確認する（既存サービスと共有するパッケージを動かさないため）。

### 任意: 1GB のスワップ（安全余裕）
スワップがないので、メモリ逼迫時の保険として作ってよい。**任意**。ただしスワップを有効にすると、既存サービスの挙動も変わる（swappiness の既定 60 により、空きがあっても一部がスワップに出うる）。中継ユニットは `MemorySwapMax=0` でスワップ不使用にしてあるが、既存サービス側には効かない点を理解したうえで作ること。
```bash
sudo fallocate -l 1G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
free -m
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
配置前に、dist と依存が揃っているか確認する（ここで失敗したら送らない）。Mac の `node` はこのローカル確認にだけ使う（VM では `/opt/node22` を使う）。
```bash
ls /tmp/relay-deploy/dist/server.js /tmp/relay-deploy/node_modules/google-auth-library
(cd /tmp/relay-deploy && node -e "import('google-auth-library').then(()=>console.log('ok'))")
(cd /tmp/relay-deploy && node dist/server.js)   # "Missing required environment variables: ..." だけが出れば正常
```
依存は純 JS（ネイティブモジュールなし）なので、Mac で作った `node_modules` をそのまま x86_64 の Linux で使える。`src/` `test/` はルート直下のものだけ送らない（除外は `/src` のように先頭を `/` で固定する。固定しないと `node_modules` 内の依存コード、例えば google-auth-library の `build/src/` まで消えて起動に失敗する）。

**注意: `rsync --delete` は宛先の余計なファイルを削除する破壊的な操作。** 消えるのは `/tmp/relay-stage/` と `/opt/community-calendar/relay/` の中身だけで、`/var/lib/community-calendar`（データ）や `/etc/community-calendar`（設定）、既存サービスのディレクトリには一切触れない。宛先パスを打ち間違えないこと。
```bash
rsync -a --delete --exclude /src --exclude /test --exclude /tsconfig.json \
  -e "ssh -i ~/.ssh/<KEY>" /tmp/relay-deploy/ ubuntu@<VM_PUBLIC_IP>:/tmp/relay-stage/
ssh -i ~/.ssh/<KEY> ubuntu@<VM_PUBLIC_IP> \
  'sudo rsync -a --delete /tmp/relay-stage/ /opt/community-calendar/relay/ && sudo chown -R root:root /opt/community-calendar/relay'
```

## 6. 環境変数ファイル

```bash
# Mac から雛形を送る
scp -i ~/.ssh/<KEY> relay/deploy/relay.env.example ubuntu@<VM_PUBLIC_IP>:/tmp/relay.env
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
scp -i ~/.ssh/<KEY> relay/deploy/community-calendar-relay.service relay/deploy/keepalive.cron \
  relay/deploy/Caddyfile ubuntu@<VM_PUBLIC_IP>:/tmp/
# VM で
sudo install -m 644 /tmp/community-calendar-relay.service /etc/systemd/system/
sudo sed 's/<IP-HYPHEN>/<実際のIP-HYPHEN>/' /tmp/Caddyfile | sudo tee /etc/caddy/Caddyfile >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now community-calendar-relay
sudo systemctl reload caddy || sudo systemctl restart caddy
systemctl status community-calendar-relay --no-pager
curl -sS http://127.0.0.1:8787/healthz   # {"ok":true}
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/healthz   # 手順 1 のベースラインと同じ値であること
```
任意: 疎通確認の cron（既存の crontab とは別ファイル）。
```bash
sudo install -m 644 /tmp/keepalive.cron /etc/cron.d/community-calendar-keepalive
```

## 8. 公開の確認

```bash
curl -sS https://<IP-HYPHEN>.sslip.io/healthz        # {"ok":true}
curl -v https://<IP-HYPHEN>.sslip.io/healthz 2>&1 | grep -i issuer   # Let's Encrypt
```
証明書が取れないときは `sudo journalctl -u caddy -n 50`（OCI セキュリティリストの 80/443 の開放漏れが多い）。

## 9. 画面側の切り替え

GitHub の Settings > Secrets and variables > Actions > Variables で次を設定する。
- `VITE_RELAY_URL` = `https://<IP-HYPHEN>.sslip.io`
- `VITE_APP_URL` = `https://riarumogura.github.io/community-calendar/`

その後 Actions の Pages デプロイを再実行する。

## 10. 中継の更新

コード変更後は 5 の手順（build → deploy → rsync）をやり直し、VM で再起動する。
```bash
ssh -i ~/.ssh/<KEY> ubuntu@<VM_PUBLIC_IP> 'sudo systemctl restart community-calendar-relay'
```
設定の更新は `/etc/community-calendar/relay.env` を編集して同じく再起動。データは `/var/lib/community-calendar`（バックアップするならここ）。

## 11. 記録の置き場所

VM 名・公開 IP・sslip のホスト名は秘書のメモ（`.company/secretary/notes/YYYY-MM-DD-decisions.md`）に書く。**公開リポジトリには書かない。**

## 12. ロールバック（中継と Caddy を完全に外す）

既存の 8080 サービスとシステムの Node には触れない。
```bash
# 中継
sudo systemctl disable --now community-calendar-relay
sudo rm -f /etc/systemd/system/community-calendar-relay.service /etc/cron.d/community-calendar-keepalive
sudo systemctl daemon-reload
sudo rm -rf /opt/community-calendar /etc/community-calendar
sudo rm -rf /var/lib/community-calendar      # 中継のデータ。必要なら先にバックアップ
sudo userdel ccrelay
sudo rm -rf /opt/node22                      # 専用 Node。システムの Node（/usr/bin/node）とは別物
# Caddy
sudo systemctl disable --now caddy
sudo apt-get purge -y caddy
sudo rm -f /etc/apt/sources.list.d/caddy-stable.list /usr/share/keyrings/caddy-stable-archive-keyring.gpg
# iptables: 80/443 を閉じる（8080 と 22 は残す）
sudo iptables -D INPUT -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -D INPUT -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo iptables -L INPUT -n --line-numbers     # 8080 と 22 が残っていることを確認してから
[ -f /etc/iptables/rules.v4 ] && sudo cp -a /etc/iptables/rules.v4 /root/rules.v4.bak-$(date +%Y%m%d%H%M)
sudo iptables-save > /tmp/rules.now
sudo diff /etc/iptables/rules.v4 /tmp/rules.now   # 差分が 80/443 の ACCEPT 行の削除だけであること
sudo netfilter-persistent save
# 戻すとき: sudo iptables-restore < /root/rules.v4.bak-<日時>
# スワップを作っていた場合（任意）
sudo swapoff /swapfile && sudo rm /swapfile && sudo sed -i '\#^/swapfile #d' /etc/fstab
```
最後に OCI コンソールのセキュリティリストから 80/443 のルールを削除し、`curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/healthz` を実行し、手順 1 のベースラインと同じ値であることを確認する。
