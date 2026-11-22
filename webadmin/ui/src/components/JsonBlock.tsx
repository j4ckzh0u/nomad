import { Collapse, Typography } from 'antd'

/** Collapsed raw-JSON viewer for detail drawers — debug/advanced use only. */
export default function JsonBlock({ data, label = 'Raw JSON (advanced)' }: { data: unknown; label?: string }) {
  return (
    <Collapse
      size="small"
      items={[{
        key: 'json',
        label: <Typography.Text type="secondary" style={{ fontSize: 12 }}>{label}</Typography.Text>,
        children: (
          <pre style={{ background: '#0d1117', color: '#c9d1d9', padding: 12, borderRadius: 6, overflow: 'auto', maxHeight: 480, fontSize: 12, margin: 0 }}>
            {JSON.stringify(data ?? {}, null, 2)}
          </pre>
        ),
      }]}
    />
  )
}
