import { materials } from '../presets/materials.js'

import { tasks } from '../presets/tasks.js'

/** Chinese workbench labels and editable draft starters. */
export const zh = {
  'brand.name': '产品工作台',
  'plugin.info': '插件信息',
  'plugin.version': '版本',
  'materials.title': '材料助手',
  'materials.hint': '选择材料后，可以直接说需求或上传附件。',
  'materials.format': 'PPTX',
  ...Object.fromEntries(materials.flatMap(({ id, name, detail }) => [
    [`materials.${id}.name`, name],
    [`materials.${id}.detail`, detail],
  ])),
  'workspace.required': '请先在左侧添加工作区，再开始任务。生成的文件保存在工作区。',
  'workspace.loading': '正在加载工作区…',
  'workspace.error': '暂时无法读取工作区。请检查连接后重试。',
  'workspace.noAccess': '当前账号没有新建会话权限。',
  'tasks.title': '产品经理常用任务',
  'tasks.hint': '选择任务后直接输入需求，或发送「开始」逐步补充。对话中输入「/」可调用其他任务和材料。',
  ...Object.fromEntries(tasks.flatMap(({ id, name, detail }) => [
    [`tasks.${id}.label`, name],
    [`tasks.${id}.detail`, detail],
  ])),
}

/** English fallback labels and editable draft starters. */
export const en = {
  'brand.name': 'Product Workbench',
  'plugin.info': 'Plugin information',
  'plugin.version': 'Version',
  'materials.title': 'Material assistant',
  'materials.hint': 'Choose a material, then describe what you need or attach files.',
  'materials.format': 'PPTX',
  ...Object.fromEntries(materials.flatMap(({ id, englishName, englishDetail }) => [
    [`materials.${id}.name`, englishName],
    [`materials.${id}.detail`, englishDetail],
  ])),
  'workspace.required': 'Add a workspace in the sidebar before starting a task. Files are saved there.',
  'workspace.loading': 'Loading workspaces…',
  'workspace.error': 'Could not load workspaces. Check the connection and try again.',
  'workspace.noAccess': 'Your account cannot create a session.',
  'tasks.title': 'Product management tasks',
  'tasks.hint': 'Choose a task, then describe what you need or send “Start” for guidance. Type “/” in a chat to use another workflow.',
  ...Object.fromEntries(tasks.flatMap(({ id, englishName, englishDetail }) => [
    [`tasks.${id}.label`, englishName],
    [`tasks.${id}.detail`, englishDetail],
  ])),
}
