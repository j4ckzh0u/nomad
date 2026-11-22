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
