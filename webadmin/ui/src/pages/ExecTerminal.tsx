import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { Button, Input, Select, Space, Typography } from 'antd'
import { api } from '../api/client'
import { useI18n } from '../i18n'

// Nomad alloc exec speaks a JSON protocol over websocket:
//   server -> {"stdout":{"data":"<base64>"}} | {"stderr":{...}} | {"exited":true,"result":{"exit_code":N}}
//   client -> {"stdin":{"data":"<base64>"}} | {"tty_size":{"height":H,"width":W}} | {} (heartbeat)

function b64encode(s: string): string {
  const bytes = new TextEncoder().encode(s)
  let bin = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(bin)
}

function b64decode(b64: string): string {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new TextDecoder().decode(bytes)
}

export default function ExecTerminal({ clusterId, allocId }: { clusterId: string; allocId: string }) {
  const { t } = useI18n()
  const hostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const wsRef = useRef<WebSocket | null>(null)
  const fitRef = useRef<FitAddon | null>(null)

  const [tasks, setTasks] = useState<string[]>([])
  const [task, setTask] = useState('')
  const [cmdJson, setCmdJson] = useState('["sh"]')
  const [connected, setConnected] = useState(false)
  const [status, setStatus] = useState('')

  // Load task names from the allocation's TaskStates.
  useEffect(() => {
    api.proxy<{ TaskStates?: Record<string, unknown> }>(clusterId, `/allocation/${allocId}`)
      .then((a) => {
        const names = Object.keys(a.TaskStates ?? {})
        setTasks(names)
        setTask((t) => t || names[0] || '')
      })
      .catch(() => setTasks([]))
  }, [clusterId, allocId])

  useEffect(() => {
    if (!hostRef.current) return
    const term = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      fontFamily: 'Menlo, Consolas, monospace',
      theme: { background: '#0d1117' },
      scrollback: 5000,
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(hostRef.current)
    fit.fit()
    termRef.current = term
    fitRef.current = fit
    const onResize = () => {
      try { fit.fit() } catch { /* hidden */ }
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ tty_size: { height: term.rows, width: term.cols } }))
      }
    }
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      wsRef.current?.close()
      term.dispose()
      termRef.current = null
    }
  }, [])

  const disconnect = () => {
    wsRef.current?.close()
    wsRef.current = null
    setConnected(false)
    setStatus(t('exec.disconnected'))
  }

  const connect = () => {
    const term = termRef.current
    if (!term || !task) return
    let cmd: string[]
    try {
      cmd = JSON.parse(cmdJson)
      if (!Array.isArray(cmd) || cmd.some((c) => typeof c !== 'string')) throw new Error('not a string array')
    } catch {
      setStatus(t('exec.errCmd'))
      return
    }
    disconnect()
    term.reset()
    setStatus(t('exec.connecting'))

    const proto = location.protocol === 'https:' ? 'wss' : 'ws'
    const q = new URLSearchParams({
      task,
      command: JSON.stringify(cmd),
      tty: 'true',
    })
    const url = `${proto}://${location.host}/api/v1/clusters/${clusterId}/proxy/v1/client/allocation/${allocId}/exec?${q}`
    const ws = new WebSocket(url)
    wsRef.current = ws

    ws.onopen = () => {
      setConnected(true)
      setStatus(t('exec.connected'))
      ws.send(JSON.stringify({ tty_size: { height: term.rows, width: term.cols } }))
    }
    ws.onmessage = (ev) => {
      let frame: {
        stdout?: { data?: string }
        stderr?: { data?: string }
        exited?: boolean
        result?: { exit_code?: number }
      }
      try { frame = JSON.parse(ev.data) } catch { term.write(ev.data); return }
      if (frame.stdout?.data) term.write(b64decode(frame.stdout.data))
      if (frame.stderr?.data) term.write(b64decode(frame.stderr.data))
      if (frame.exited) {
        term.write(`\r\n\x1b[90m[process exited${frame.result?.exit_code != null ? `, code ${frame.result.exit_code}` : ''}]\x1b[0m\r\n`)
        setConnected(false)
        setStatus(t('exec.exited'))
      }
    }
    ws.onclose = (ev) => {
      if (wsRef.current === ws) wsRef.current = null
      setConnected(false)
      if (ev.code !== 1000) setStatus(`${t('exec.closed').replace('{code}', String(ev.code))}${ev.reason ? ': ' + ev.reason : ''}`)
    }
    ws.onerror = () => setStatus(t('exec.wsErr'))

    const onData = term.onData((d) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ stdin: { data: b64encode(d) } }))
      }
    })
    const heartbeat = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.send('{}')
    }, 10_000)
    const origClose = ws.onclose
    ws.onclose = (ev) => { clearInterval(heartbeat); onData.dispose(); origClose?.call(ws, ev) }
  }

  return (
    <div>
      <Space style={{ marginBottom: 8 }} wrap>
        <Select
          style={{ minWidth: 180 }}
          value={task || undefined}
          onChange={setTask}
          options={tasks.map((t) => ({ value: t, label: t }))}
          placeholder={t('exec.taskPh')}
          disabled={connected}
        />
        <Input
          style={{ width: 220 }}
          value={cmdJson}
          onChange={(e) => setCmdJson(e.target.value)}
          disabled={connected}
          placeholder={t('exec.cmdPh')}
        />
        {connected ? (
          <Button danger onClick={disconnect}>{t('exec.disconnect')}</Button>
        ) : (
          <Button type="primary" onClick={connect} disabled={!task}>{t('exec.connect')}</Button>
        )}
        <Typography.Text type="secondary">{status}</Typography.Text>
      </Space>
      <div
        ref={hostRef}
        style={{ background: '#0d1117', borderRadius: 6, padding: 4, height: 380 }}
      />
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        {t('exec.hint')}
      </Typography.Text>
    </div>
  )
}
