# 事件、投递和登记状态机

| 操作 | 前置条件 | 同一事务内的变化 |
| --- | --- | --- |
| 发布 | 新 eventId，目标为当前或下一可登记代次 | active，revision=1，每个目标一条 pending，attempt=1 |
| 暂停 | active + 当前 revision | paused，阻止新的领取；已领取项仍可回执 |
| 重试 | active 或 paused + 当前 revision | active，仍有效登记的每条 failed 回到 pending 并递增 attempt、清空 claimId |
| 取消 | active 或 paused + 当前 revision | cancelled，pending 和 claimed 同时转 cancelled |
| 领取 | active、pending、有效登记、当前 attempt | claimed，绑定客户端随机 claimId |
| 回执 | claimed、当前 attempt 和 claimId、有效登记 | healthy 或 failed，创建唯一不可变回执 |
| 撤销 | 指定代次有效 | 清除凭据，记录撤销时间，取消该代次的 pending 和 claimed |

名单冻结后不能追加机器。重复发布相同 eventId、规范化名单和载荷返回当前事件；更改内容返回 409。事件修改以 revision 比较交换；同一操作重复提交旧 revision 返回 409，读取最新事件确认。重试不会重复开启 healthy、claimed 或 cancelled 投递。

领取幂等键为 (eventId, machineId, epoch, attempt, claimId)。相同 claim 在 claimed 状态可重读，其他 claim 冲突。回执槽为 (eventId, machineId, epoch, attempt)，首次写入固定 claimId、outcome 和 receivedAt。有效凭据重放完全相同的历史 ACK 返回首次时间；修改结果、提前 ACK、上一代次的 ACK 均无法推进当前投递。

取消与 ACK 按数据库提交顺序裁决。取消先提交则其后的新 ACK 返回 409；ACK 先提交则保留终态和回执。暂停不撤回已发出的 claim。取消只改变服务端授权，无法回收已经在机器上发生的操作。每次接受的变更和审计共同提交；协议重放不重复记账。

登记时票据限定家庭、机器、代次和 proof，消费与生成凭据同一事务完成。相同 machineId 的有效登记唯一。复制 ID 无法替代 proof 或凭据。完整复制凭据的两台机器在 bearer 模型下无法区分；应撤销该代次、清除副本、签发新票。仅轮换凭据不改变代次。改绑家庭须在原家庭撤销，再在新家庭核验并配对。独立家庭数据库无法跨库原子撤销；管理员需确认原撤销完成。新家庭独立分配代次，原家庭的凭据、票据和投递不可移用。

配置挑战由成员签发请求创建。活动代次的机器把未过期挑战推进到已签发证明，成员消费证明后进入已关联。授权、期限和单次消费条件均在写入时检查。当前代次的每个 profileId 只允许一条关联；撤销保留历史记录，下一代次重新验证。
