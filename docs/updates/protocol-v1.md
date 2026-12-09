# 机器更新控制协议 v1

每个控制库对应一个家庭。数据库首次迁移生成 128 位随机 `controlFamilyId`，备份恢复应保留此值。管理员只能管理本部署。机器在本地生成随机 128 位 `machineId`，同一机器的多个用户共用登记。两者和客户端生成的 `eventId`、`claimId` 均编码为 32 个小写十六进制字符。登记身份为家庭、机器、正整数 `epoch` 三元组。首次为 1，撤销后递增。

`profileId` 标识一台机器上的一个用户配置，`memberDeviceId` 是该成员真实同步使用的 deviceId。同一机器支持多个配置。关联由成员令牌持有人和对应登记的机器共同确认。业务库继续根据真实 sync 判定用户合规和用量。

## 请求与响应

POST 使用 JSON，必须包含数字 `updateProtocol: 1`。额外字段会被拒绝。GET 使用下表指定的 v1 路径。成功响应及协议错误带 `updateProtocol: 1`。时间均为服务端生成的 Unix 毫秒 UTC。所有接口使用 HTTPS；机器凭据只放入 Authorization Bearer 头。管理端沿用后台密钥或现有管理员 cookie 和 CSRF 规则。

| 方法和路径 | 请求字段（省略公共协议号） | 结果 |
| --- | --- | --- |
| POST /api/admin/pairing-tickets | machineId, epoch, challenge | 201，ticket、controlFamilyId、expiresAt |
| POST /api/client/machines/enroll | machineId, epoch, controlFamilyId, ticket, proof | 201，credential 和 epoch |
| POST /api/client/machines/rotate-credential | 空对象字段集 | 替换 credential |
| POST /api/client/profiles/challenge | machineId, epoch, profileId, memberDeviceId | 成员 Bearer，201 返回 challenge、expiresAt |
| POST /api/client/machines/profile-proof | challenge | 机器 Bearer，201 返回一次性 proof |
| POST /api/client/profiles/associate | proof | 原成员 Bearer，返回 associated=true |
| POST /api/admin/machines/revoke | machineId, epoch | 撤销该代次 |
| GET /api/admin/machines/{machineId} | | 登记历史、按代次记录的 profiles、审计 |
| POST /api/admin/update-events/preview | eventId, targets, payload | 校验并返回规范化名单和载荷，不预留身份 |
| POST /api/admin/update-events | 同 preview | 冻结名单并发布，返回 eventId、state、revision |
| GET /api/admin/update-events/{eventId} | | event、deliveries、audit，行字段使用数据库的 snake_case |
| POST /api/admin/update-events/{eventId}/{pause,cancel,retry} | revision | 比较当前版本并修改，返回新 revision |
| GET /api/client/update-events | | 本登记的可领取项和已领取未回执项 |
| POST /api/client/update-events/{eventId}/claim | attempt, claimId | 返回确认的 attempt、claimId |
| POST /api/client/update-events/{eventId}/acks | attempt, claimId, outcome | outcome 为 healthy 或 failed，返回首次 receivedAt |

机器的随机 proof 为 32 字节的小写十六进制编码。管理员通过可信本地渠道核对机器 ID 和 challenge（对 proof 的 **64 字符 UTF-8 文本**做 SHA-256，输出小写 hex）。管理员签发五分钟票据；登记需同时持票和原 proof。客户端应在发起登记前确认目标家庭。过期以 now >= expiresAt 判定。服务端只持久化票据与机器凭据的 SHA-256，不在审计中保存秘密。客户端应把凭据保存在机器受限存储，禁止放在 URL、日志或用户配置。轮换即时失效旧凭据。登记或轮换成功但响应丢失时，管理员核对机器后撤销并重新配对。

发布名单为 1–64 个不同机器的 `{machineId,epoch}`，允许当前有效代次或尚待配对的下一代次。每个活动只接受以下载荷：

```json
{"type":"client.update","targetVersion":"1.2.3","releaseDigest":"sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","trustEpoch":1}
```

targetVersion 为不超过 128 字符的严格 SemVer 2.0.0，允许预发布与构建信息，例如 1.2.3-rc.1+build。数字核心和纯数字预发布标识禁止前导零。拒绝 v 前缀、tag、范围、空白和第四段。摘要为 sha256 加冒号及 64 个小写十六进制字符。trustEpoch 为正安全整数。协议不接收命令、URL、路径或安装参数。轮询返回上述载荷的平铺字段以及 eventId、attempt、claimId、state。模拟客户端只确认协议流转。

## 本机用户配置关联

1. 用户组件生成 32 位小写 hex 的 profileId，使用原成员 Bearer 向看板申请 60 秒挑战。挑战绑定成员、机器、登记代次、profileId 和同步使用的 memberDeviceId（1–32 个字母、数字、下划线或连字符）。
2. 用户组件仅将 challenge 发给本机机器组件。机器组件使用自己的凭据向已配置的看板换取单次 proof，再通过同一 IPC 通道交回用户组件。
3. 用户组件以成员 Bearer 提交 proof。看板在同一事务内核验有效成员、匹配机器代次、期限和唯一配置，记录关联及审计。凭据轮换后以有效凭据继续，机器重新登记后须为新代次重新关联。重复消费返回 403。缺失或过期的未完成证明可重新申请。

Node 参考实现位于 `packages/cli/src/profile-association.mjs`。机器宿主将已授权用户子进程的专属继承 IPC 句柄传给 `answerProfileChallenge`，用户组件运行 `associateProfile`。宿主负责按目标 OS 用户身份启动可信用户组件，并从子进程环境移除机器凭据。IPC 仅传挑战和证明，成员令牌直接提交给看板，机器端使用自身配置的看板地址。成员端与机器端分别保留所配置的源和部署子路径，例如配置 https://board.test/team 时，凭据请求发往该源的 /team/api/client/ 下，HTTP 重定向会报错。PR1 的双进程测试使用当前 OS 用户验证该通道；系统登录集成在后续平台工作包交付。

## 错误与重试

| HTTP | code | 客户端处理 |
| --- | --- | --- |
| 400 | INVALID_REQUEST | 修正字段、版本或协议号 |
| 401 | MEMBER_UNAUTHORIZED | 以有效成员令牌验证配置身份 |
| 429 | RATE_LIMITED | 按成员鉴权限制退避 |
| 403 | ASSOCIATION_DENIED | 检查成员、机器代次、证明过期或重放 |
| 401 | MACHINE_UNAUTHORIZED | 停止轮询，核对轮换或撤销 |
| 403 | PAIRING_DENIED | 核对家庭、代次、proof、过期或重放 |
| 404 | UNKNOWN_EVENT | 核对管理员查询的事件 ID |
| 409 | STATE_CONFLICT | 重读状态或回执，核对幂等键 |
| 426 | CLIENT_VERSION_TOO_OLD | 业务 sync 返回 updateRequired=true，控制路由继续提供服务 |

现有公共层对错误 JSON 返回 400、超大请求返回 413。管理员鉴权沿用原有 401、403、429、503 响应体。机器正常每 180 秒轮询并错峰，网络错误应退避。发布、领取和回执应持久化各自幂等键后再请求。参见 [状态机](state-machine.md)。

PR2 的 releaseDigest、trustEpoch、发行序号和签名输入见[可信发行 v1](trusted-release-v1.md)。
