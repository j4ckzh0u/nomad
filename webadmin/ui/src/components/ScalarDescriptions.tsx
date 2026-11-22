import { ReactNode } from 'react'
import { Descriptions, Tag, Typography } from 'antd'

function isScalar(v: unknown): v is string | number | boolean | null {
  return v === null || ['string', 'number', 'boolean'].includes(typeof v)
}

function fmtVal(v: unknown): ReactNode {
  if (v === null || v === undefined || v === '') return <Typography.Text type="secondary">-</Typography.Text>
  if (typeof v === 'boolean') return <Tag color={v ? 'green' : 'default'}>{String(v)}</Tag>
  if (typeof v === 'number') return v.toLocaleString()
  return String(v)
}

/** Render an object's scalar fields as a bordered Descriptions — no raw JSON. */
export function ScalarDescriptions({ data, column = 3 }: { data: unknown; column?: number }) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return <Typography.Text type="secondary">No scalar configuration.</Typography.Text>
  }
  const entries = Object.entries(data as Record<string, unknown>).filter(([, v]) => isScalar(v))
  if (entries.length === 0) return <Typography.Text type="secondary">No scalar fields.</Typography.Text>
  return (
    <Descriptions size="small" column={column} bordered>
      {entries.map(([k, v]) => (
        <Descriptions.Item key={k} label={<Typography.Text style={{ fontSize: 12 }}>{k}</Typography.Text>}>
          {fmtVal(v)}
        </Descriptions.Item>
      ))}
    </Descriptions>
  )
}
