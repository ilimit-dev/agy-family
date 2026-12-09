# Linux 机器更新（测试通道）

| 系统 | 启动方式 | 已验证架构 | 安装来源 |
| --- | --- | --- | --- |
| Debian 12 | systemd 系统单元 | arm64 | 本地构建的测试签名 deb |
| Ubuntu 22.04 | systemd 系统单元 | arm64 | 本地构建的测试签名 deb |

包包含与目标架构、glibc 兼容的 Node ≥22.13.0。首装需要 root、可信系统时钟、可用的 systemd 和新鲜的 PR2 测试基线。包管理器负责安装运行时、稳定入口和验证器，机器服务只更新版本目录。生产包源、GPG 离线托管、构建身份、生产根密钥及轮换责任仍待维护者确定。

## 构建与安装

在 Debian/Ubuntu 的项目根目录执行构建。三个输入来自独立核验的测试公钥、PR2 签名交付目录（含 artifact.tgz、event.json、release.json）及可信的 Linux Node 可执行文件。输出目录必须尚未创建。

```sh
packaging/linux/build-test-deb.sh pins.json bundle /usr/local/bin/node dist-test
```

脚本生成临时 GPG 签名身份，交付 deb、分离签名及公钥，退出时删除临时密钥目录。通过独立渠道确认公钥指纹后再导入专用 keyring 和验签。仅当 gpgv 成功时安装。dpkg 本身不会检查分离签名。

```sh
gpg --show-keys --fingerprint dist-test/test-package-key.asc
gpg --dearmor --output ./test-package.gpg dist-test/test-package-key.asc
gpgv --keyring "$PWD/test-package.gpg" dist-test/agy-family-machine-test.deb.sig dist-test/agy-family-machine-test.deb &&
  sudo apt install ./dist-test/agy-family-machine-test.deb
```

首次安装以服务账户验签、解包基线并运行健康检查。单元在多用户启动时由 systemd 启动，排序早于 systemd-user-sessions。每次退出后等待 5 秒重启，网络错误从 5 秒开始指数退避，正常每 180 秒轮询并附加 0–15 秒错峰。普通用户可查看 `systemctl status agy-family-machine`、`cat /var/lib/agy-family/status.json` 和 `/usr/bin/agy-family --version`。

## 登记

管理员将 /etc/agy-family/machine.json 的 board 设为本家庭 HTTPS 基址，可含部署子路径。trust 指向独立信任通道，releases 指向以斜杠结尾的版本目录父地址。仅隔离测试可用 127.0.0.1 回环 HTTP。按协议核对设备与家庭，在停止服务后以对应账户运行固定登记工具。

```sh
sudo systemctl stop agy-family-machine
pair() {
  sudo -u agy-family /usr/bin/flock -n /var/lib/agy-family/private/updater.lock \
    /usr/lib/agy-family/node /usr/lib/agy-family/enroll.mjs "$@"
}
pair challenge 1
# 管理员用输出的 machineId、epoch、challenge 向家庭签发一次性票据。
# ticket.json 由操作者保管，权限 0600。家庭 ID 通过可信渠道独立核实。
pair redeem "$confirmed_family_id" < ticket.json
sudo systemctl start agy-family-machine
```

证明与凭据均留在 private 目录。轮换、撤销或登记响应丢失后，依照协议核对服务端代次与未结 delivery，必要时撤销旧登记后使用下一代次配对。

## 目录和权限

| 路径 | 所有者、权限及用途 |
| --- | --- |
| /usr/bin/agy-family | root，0755。普通用户以自己的身份启动选中版本；拒绝 root 调用。 |
| /usr/lib/agy-family | root，0755。固定 Node、启动和更新代码、解包助手及签名基线。 |
| /usr/lib/agy-family/versions | agy-family，0755。普通用户可读已安装代码。只有服务账户或 root 可写。 |
| /etc/agy-family | root。machine.json 为非秘密配置，test-release-pins.json 是包内独立置入的公钥。 |
| /var/lib/agy-family | agy-family，0755。active.json、status.json 为 0644。previous.json 为 0600。 |
| /var/lib/agy-family/private | agy-family，0700。凭据、配对证明、trust.db、journal.json、healthy.json、outbox.json 及独占锁。 |

系统服务使用无登录 shell 的独立账户，ProtectSystem=strict 配合两个可写目录，ProtectHome 隔离用户主目录，同时启用 PrivateTmp、PrivateDevices、NoNewPrivileges、空能力集和地址族限制。健康探针只运行固定 launcher 的 --version，HOME 为 /nonexistent。机器端无需成员 token，不采集用户用量。

## 更新和恢复

1. 使用机器凭据轮询，持久化随机 claimId 后领取。控制面只选择精确版本和签名清单，下载位置由本机配置决定。每轮刷新独立 trust，PR2 验证器核验序号、信任代次、签名、来源、Node engines、摘要及长度。
2. 在 versions 同一文件系统内暂存已验证的字节，限制解包大小、文件数，拒绝链接与越界路径。先同步文件和目录，再 rename。重复同版本只接受相同包摘要。
3. 记录切换意图，原子替换 active.json，退出让 systemd 重启。新启动 ID 的进程核对实际 CLI 版本、固定入口和 journal/outbox 读写。先落盘健康状态和 outbox，再发送原始 attempt、claimId 的终态 ACK。
4. 探针失败时只尝试事务开始时记录的最近本地健康版本。该版本通过探针后，失败回执仍指向原活动。回滚也失败或本地 journal 损坏则进入 rescue，保留现场。状态为 credential-revoked 或 receipt-conflict 时暂停，需管理员对账后重启。
5. 救援时停止单元，从管理员可核验的控制面审计、签名包和本机记录确认最后健康版本、未决 claim 与信任水位。修复磁盘、运行时或受损文件后重启；无法证明本机水位时，保留故障记录、撤销旧凭据并经可信包重新引导，使用新登记。禁止从缓存目录挑最大版本或清空 trust.db 后继续旧登记。

升级基线同样先核验 deb 签名，再通过 apt 安装。正常卸载 `sudo apt remove agy-family-machine-test` 停止并禁用服务，保留凭据、状态、信任水位、账户和已暂存版本以便重装。显式 `sudo apt purge agy-family-machine-test` 会删除这些数据及包配置；服务端登记由家庭管理员撤销。

## 在隔离系统中复验

在临时目录用 `node test/fixtures/linux-packages.mjs <新目录>` 生成独立公钥、基线、可用候选包和健康超时包。每次运行生成新签名身份，签名私钥仅在生成进程内存中存在。将项目、公钥、交付目录和匹配架构的 Node 放入一次性 Debian 12 / Ubuntu 22.04 systemd 实例，按上文构建、验签、安装。保存构建文件到实例的持久目录。关闭再启动实例，核对启动 ID 已变化、单元 active 且 loginctl 无用户会话。

在每个实例中从项目根目录以 root 运行以下测试。脚本使用真实 systemd、PR1 SQLite 控制接口、回环签名包源、tmpfs 写满、SIGKILL 和一次性故障注入，最后会改动配置并删除测试包。

```sh
node test/linux/machine-e2e.mjs --disposable-guest "$bundles" "$output/agy-family-machine-test.deb"
test/linux/package-lifecycle.sh --disposable-guest "$output"
```
