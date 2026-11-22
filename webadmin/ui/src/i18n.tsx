import { createContext, useContext, useState, ReactNode, useCallback } from 'react'

export type Lang = 'en' | 'zh'

const dict = {
  en: {
    'menu.group.overview': 'Overview',
    'menu.group.workloads': 'Workloads',
    'menu.group.infrastructure': 'Infrastructure',
    'menu.group.access': 'Access Control',
    'menu.group.operations': 'Operations',
    'menu.group.system': 'System',
    'menu.dashboard': 'Dashboard',
    'menu.jobs': 'Jobs',
    'menu.evaluations': 'Evaluations',
    'menu.deployments': 'Deployments',
    'menu.allocations': 'Allocations',
    'menu.nodes': 'Nodes',
    'menu.namespaces': 'Namespaces',
    'menu.nodePools': 'Node Pools',
    'menu.quotas': 'Quotas',
    'menu.variables': 'Variables',
    'menu.storage': 'Storage',
    'menu.services': 'Services',
    'menu.acl': 'ACL',
    'menu.sentinel': 'Sentinel',
    'menu.operator': 'Operator',
    'menu.metrics': 'Metrics',
    'menu.clusters': 'Clusters',
    'menu.users': 'Users',
    'menu.sso': 'SSO',
    'menu.audit': 'Audit',
    'header.cluster': 'Cluster:',
    'header.selectCluster': 'Select cluster',
    'header.signOut': 'Sign out',
    'login.title': 'Nomad Webadmin',
    'login.username': 'Username',
    'login.password': 'Password',
    'login.signIn': 'Sign in',
    'login.or': 'or',
    'login.sso': 'Sign in with SSO',
    'login.ssoFailed': 'SSO login failed',
    'jobEdit.form': 'Form',
    'jobEdit.hcl': 'HCL',
    'jobEdit.json': 'JSON Spec',
    'jobEdit.generate': 'Generate HCL',
    'jobEdit.tip.job_id': 'Unique identifier for the job. Lowercase letters, numbers, and dashes; must be unique within the namespace.',
    'jobEdit.tip.namespace': 'Isolation boundary for jobs. "default" unless you have created other namespaces.',
    'jobEdit.tip.type': 'service = long-running; batch = run-to-completion; sysbatch = system batch; system = one per eligible node.',
    'jobEdit.tip.datacenters': 'Comma-separated list of datacenter names the job may run in (e.g. dc1). Must match a server datacenter.',
    'jobEdit.tip.node_pool': 'Restrict scheduling to a specific node pool. Leave empty to use the default pool.',
    'jobEdit.tip.priority': 'Scheduling priority 1-100. Higher wins when resources are contended. 50 is the default.',
    'jobEdit.tip.group_name': 'A job can have multiple task groups; each group gets its own set of allocations.',
    'jobEdit.tip.count': 'Number of allocations (instances) to run for this group. 0 stops the workload.',
    'jobEdit.tip.task_name': 'Name of the task inside the group. Referenced by logs, exec, and restart policies.',
    'jobEdit.tip.driver': 'Execution driver on the client node. raw_exec runs directly on host; docker needs the Docker driver enabled.',
    'jobEdit.tip.command': 'The executable to run inside the task (e.g. /bin/sh, /bin/bash).',
    'jobEdit.tip.args': 'Command-line arguments, one per line.',
    'jobEdit.tip.env': 'Environment variables for the task, KEY=VALUE, one per line.',
    'jobEdit.tip.cpu': 'CPU in MHz reserved per allocation. Nomad enforces this as a hard reservation.',
    'jobEdit.tip.memory': 'Memory in MB reserved per allocation. Hard reservation; task is killed if it exceeds it (with limits).',
    'jobEdit.tip.restart_mode': 'fail = give up after attempts; delay = wait then retry; restart = keep retrying indefinitely.',
    'jobEdit.tip.restart_attempts': 'How many times to restart before the allocation is marked failed.',
    'jobEdit.tip.restart_interval': 'Window in which restart attempts are counted (e.g. 30m).',
    'jobEdit.tip.restart_delay': 'How long to wait before the first restart attempt (e.g. 15s).',
  },
  zh: {
    'menu.group.overview': '概览',
    'menu.group.workloads': '工作负载',
    'menu.group.infrastructure': '基础设施',
    'menu.group.access': '访问控制',
    'menu.group.operations': '运维',
    'menu.group.system': '系统',
    'menu.dashboard': '仪表盘',
    'menu.jobs': '任务',
    'menu.evaluations': '评估',
    'menu.deployments': '部署',
    'menu.allocations': '分配',
    'menu.nodes': '节点',
    'menu.namespaces': '命名空间',
    'menu.nodePools': '节点池',
    'menu.quotas': '配额',
    'menu.variables': '变量',
    'menu.storage': '存储',
    'menu.services': '服务',
    'menu.acl': 'ACL',
    'menu.sentinel': 'Sentinel',
    'menu.operator': '操作员',
    'menu.metrics': '指标',
    'menu.clusters': '集群',
    'menu.users': '用户',
    'menu.sso': '单点登录',
    'menu.audit': '审计',
    'header.cluster': '集群:',
    'header.selectCluster': '选择集群',
    'header.signOut': '退出登录',
    'login.title': 'Nomad 管理平台',
    'login.username': '用户名',
    'login.password': '密码',
    'login.signIn': '登录',
    'login.or': '或',
    'login.sso': '使用 SSO 登录',
    'login.ssoFailed': 'SSO 登录失败',
    'jobEdit.form': '表单',
    'jobEdit.hcl': 'HCL',
    'jobEdit.json': 'JSON 规范',
    'jobEdit.generate': '生成 HCL',
    'jobEdit.tip.job_id': '任务的唯一标识。只允许小写字母、数字和连字符；在命名空间内必须唯一。',
    'jobEdit.tip.namespace': '任务的隔离边界。除非你创建了其他命名空间，否则用 default。',
    'jobEdit.tip.type': 'service=长驻服务; batch=运行即完成; sysbatch=系统批处理; system=每个合格节点各跑一个。',
    'jobEdit.tip.datacenters': '逗号分隔的机房(DC)名称列表,任务只能调度到这些 DC。需与 server 配置的 datacenter 一致。',
    'jobEdit.tip.node_pool': '把任务限制在指定节点池。留空则使用默认节点池。',
    'jobEdit.tip.priority': '调度优先级 1-100,资源紧张时高优先级先获得资源。50 为默认值。',
    'jobEdit.tip.group_name': '一个 job 可包含多个 task group,每个 group 独立分配 allocation。',
    'jobEdit.tip.count': '该 group 要运行的 allocation(实例)数量。设为 0 即停止该负载。',
    'jobEdit.tip.task_name': 'group 内任务的名称,日志、exec、重启策略都以此为准。',
    'jobEdit.tip.driver': '客户端节点上的执行驱动。raw_exec 直接在宿主机运行;docker 需要启用 Docker 驱动。',
    'jobEdit.tip.command': '任务内要执行的可执行文件(如 /bin/sh、/bin/bash)。',
    'jobEdit.tip.args': '命令行参数,每行一个。',
    'jobEdit.tip.env': '任务的环境变量,KEY=VALUE 格式,每行一条。',
    'jobEdit.tip.cpu': '每个 allocation 预留的 CPU(MHz),Nomad 强制硬保留。',
    'jobEdit.tip.memory': '每个 allocation 预留的内存(MB),硬保留;超限任务会被终止。',
    'jobEdit.tip.restart_mode': 'fail=重试次数用尽即放弃; delay=等待后重试; restart=无限重试。',
    'jobEdit.tip.restart_attempts': '任务失败后允许的最大重启次数,超过则标记失败。',
    'jobEdit.tip.restart_interval': '统计重启次数的时间窗口(如 30m)。',
    'jobEdit.tip.restart_delay': '首次重启前的等待时间(如 15s)。',
  },
} as const

export type DictKey = keyof (typeof dict)['en']

interface I18nCtx {
  lang: Lang
  setLang: (l: Lang) => void
  t: (k: DictKey) => string
}

const Ctx = createContext<I18nCtx>({ lang: 'en', setLang: () => {}, t: (k) => k })

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => {
    const v = localStorage.getItem('webadmin_lang')
    return v === 'zh' ? 'zh' : 'en'
  })
  const setLang = useCallback((l: Lang) => {
    localStorage.setItem('webadmin_lang', l)
    setLangState(l)
  }, [])
  const t = useCallback((k: DictKey) => dict[lang][k] ?? dict.en[k] ?? k, [lang])
  return <Ctx.Provider value={{ lang, setLang, t }}>{children}</Ctx.Provider>
}

export function useI18n() {
  return useContext(Ctx)
}
