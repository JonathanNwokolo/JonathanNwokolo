// Gera o painel de estatísticas do README (dist/stats-dark.svg e dist/stats-light.svg).
// Uso: node .github/scripts/stats.mjs <usuario>
import { mkdir, readFile, writeFile } from 'node:fs/promises'

const user = process.argv[2]
if (!user) throw new Error('Informe o usuário do GitHub')


const MONTHS = 'jan fev mar abr mai jun jul ago set out nov dez'.split(' ')
const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado']
const esc = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;')
const num = (value) => value.toLocaleString('pt-BR')

async function get(url, api = false) {
  const headers = { 'User-Agent': 'profile-stats' }
  if (api && process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`
  const res = await fetch(url, { headers })
  if (!res.ok) throw new Error(`${res.status} em ${url}`)
  return api ? res.json() : res.text()
}

async function contributions() {
  // Sem datas, a página traz os últimos 12 meses, igual ao gráfico do perfil.
  const html = await get(`https://github.com/users/${user}/contributions`)
  const dates = new Map()
  for (const [tag] of html.matchAll(/<td[^>]*data-date=[^>]*>/g)) {
    dates.set(tag.match(/\bid="([^"]+)"/)[1], tag.match(/data-date="([^"]+)"/)[1])
  }
  const days = []
  for (const [, id, text] of html.matchAll(/<tool-tip[^>]*\bfor="([^"]+)"[^>]*>([^<]*)/g)) {
    if (dates.has(id)) days.push({ date: dates.get(id), count: parseInt(text.replace(/,/g, ''), 10) || 0 })
  }
  if (days.length < 360) throw new Error(`Calendário incompleto: ${days.length} dias`)
  return days.sort((a, b) => a.date.localeCompare(b.date))
}

async function languages() {
  // Média por repositório: um projeto gigante não apaga os outros.
  let repos
  if (process.env.LANGUAGES_FILE) repos = JSON.parse(await readFile(process.env.LANGUAGES_FILE, 'utf8'))
  else {
    const list = await get(`https://api.github.com/users/${user}/repos?per_page=100`, true)
    repos = await Promise.all(list.filter((r) => !r.fork).map((r) => get(r.languages_url, true)))
  }
  const share = {}
  let used = 0
  for (const repo of repos) {
    const total = Object.values(repo).reduce((a, b) => a + b, 0)
    if (!total) continue
    used++
    for (const [name, size] of Object.entries(repo)) share[name] = (share[name] ?? 0) + size / total
  }
  if (!used) throw new Error('Nenhuma linguagem encontrada')
  const sorted = Object.entries(share).map(([name, v]) => ({ name, value: v / used })).sort((a, b) => b.value - a.value)
  const top = sorted.slice(0, 5)
  const rest = 1 - top.reduce((sum, l) => sum + l.value, 0)
  if (rest > 0.005) top.push({ name: 'Outras', value: rest })
  return top
}

function summarize(days) {
  const total = days.reduce((sum, d) => sum + d.count, 0)
  let streak = 0
  let best = 0
  const week = Array(7).fill(0)
  const byMonth = new Map()
  for (const { date, count } of days) {
    streak = count ? streak + 1 : 0
    best = Math.max(best, streak)
    week[new Date(date).getUTCDay()] += count
    byMonth.set(date.slice(0, 7), (byMonth.get(date.slice(0, 7)) ?? 0) + count)
  }
  // O primeiro mês da janela vem cortado; ficam os 12 mais recentes.
  const months = [...byMonth].slice(-12).map(([key, value]) => ({ label: MONTHS[+key.slice(5) - 1], value }))
  return { total, best, weekday: WEEKDAYS[week.indexOf(Math.max(...week))], months }
}

const THEMES = {
  dark: { text: '#F0F6FC', muted: '#9198A1', line: '#30363D', langs: ['#A78BFA', '#60A5FA', '#22D3EE', '#F472B6', '#FBBF24', '#6E7681'] },
  light: { text: '#1F2328', muted: '#59636E', line: '#D1D9E0', langs: ['#7C3AED', '#2563EB', '#0891B2', '#DB2777', '#D97706', '#818B98'] },
}

function render(theme, stats, langs, prs) {
  const c = THEMES[theme]
  const W = 846
  const text = (x, y, value, size, fill, extra = '') => `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" ${extra}>${esc(value)}</text>`

  const facts = [
    [num(prs), 'pull requests públicos'],
    [`${stats.best} dias`, 'maior sequência'],
    [stats.weekday, 'dia mais produtivo'],
  ].map(([value, label], i) => text(330 + i * 180, 44, value, 24, c.text, 'font-weight="600"') + text(330 + i * 180, 68, label, 13, c.muted)).join('')

  const left = 24, right = W - 24, top = 128, bottom = 270
  const max = Math.max(...stats.months.map((m) => m.value), 1)
  const pts = stats.months.map((m, i) => ({ ...m, x: left + (i * (right - left)) / (stats.months.length - 1), y: bottom - (m.value / max) * (bottom - top) }))
  const curve = pts.slice(1).reduce((d, p, i) => {
    const mid = (pts[i].x + p.x) / 2
    return `${d} C${mid.toFixed(1)},${pts[i].y.toFixed(1)} ${mid.toFixed(1)},${p.y.toFixed(1)} ${p.x.toFixed(1)},${p.y.toFixed(1)}`
  }, `M${pts[0].x},${pts[0].y.toFixed(1)}`)
  const marks = pts.map((p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4" fill="url(#g)"/>`
    + text(p.x.toFixed(1), (p.y - 12).toFixed(1), num(p.value), 12, c.text, 'text-anchor="middle" font-weight="600"')
    + text(p.x.toFixed(1), bottom + 24, p.label, 12, c.muted, 'text-anchor="middle"')).join('')

  let x = 0
  const bar = langs.map((l, i) => {
    const w = l.value * W
    const rect = `<rect x="${x.toFixed(1)}" y="350" width="${Math.max(w - 2, 1).toFixed(1)}" height="12" fill="${c.langs[i]}"/>`
    x += w
    return rect
  }).join('')
  const legend = langs.map((l, i) => `<circle cx="${6 + i * 141}" cy="387" r="5" fill="${c.langs[i]}"/>`
    + text(18 + i * 141, 392, `${l.name} ${Math.round(l.value * 100)}%`, 13, c.text)).join('')

  const summary = `${num(stats.total)} contribuições nos últimos 12 meses, ${num(prs)} pull requests públicos, maior sequência de ${stats.best} dias. Linguagens: ${langs.map((l) => `${l.name} ${Math.round(l.value * 100)}%`).join(', ')}.`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} 404" width="${W}" height="404" role="img" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif">
<title>${esc(summary)}</title>
<defs>
<linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${W}" y2="0"><stop stop-color="#7C3AED"/><stop offset=".5" stop-color="#3B82F6"/><stop offset="1" stop-color="#06B6D4"/></linearGradient>
<clipPath id="r"><rect y="350" width="${W}" height="12" rx="6"/></clipPath>
</defs>
${text(0, 48, num(stats.total), 48, c.text, 'font-weight="700"')}
${text(0, 72, 'contribuições em 12 meses', 13, c.muted)}
${facts}
<path d="${curve} L${right},${bottom} L${left},${bottom} Z" fill="url(#g)" opacity=".18"/>
<path d="M0,${bottom}H${W}" stroke="${c.line}"/>
<path d="${curve}" fill="none" stroke="url(#g)" stroke-width="3" stroke-linecap="round"/>
${marks}
${text(0, 336, 'Linguagens nos meus repositórios públicos', 13, c.muted)}
<g clip-path="url(#r)">${bar}</g>
${legend}
</svg>
`
}

const [days, langs, search] = await Promise.all([
  contributions(),
  languages(),
  get(`https://api.github.com/search/issues?per_page=1&q=${encodeURIComponent(`author:${user} type:pr`)}`, true),
])
const stats = summarize(days)
await mkdir('dist', { recursive: true })
for (const theme of Object.keys(THEMES)) await writeFile(`dist/stats-${theme}.svg`, render(theme, stats, langs, search.total_count))
console.log(stats, langs, search.total_count)
