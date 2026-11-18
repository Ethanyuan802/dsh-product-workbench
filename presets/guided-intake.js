/** Intake stays in the conversation; choosing a preset leaves the editor alone. */
export function guidedIntake(firstQuestion) {
  return [
    '收到「开始」、简单问候或没有可用信息的请求时，先用一句自然语言提问，等用户回复后再继续。',
    `可用的第一个问题是「${firstQuestion}」。如果用户已提供答案，直接处理或只问当前最影响产出的一个缺项。`,
    '每轮最多问一个必要问题。利用本会话已给出的事实和附件，避免重复提问或展示整张填写清单。',
    '资料足够时直接开始制作。用户要求直接出初稿时，按已有依据完成，并把未知事项标为待确认。',
  ].join('\n')
}
