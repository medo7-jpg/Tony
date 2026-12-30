// ════════════════════════════════════════════════
// AlMbda3 API Client
// أضف هذا الملف في الـ HTML قبل أي كود تاني
// <script src="api.js"></script>
// ════════════════════════════════════════════════

const API_BASE = '/api' // نفس النطاق عبر Nginx؛ لا حاجة لدومين ثابت

// ── Token management ──────────────────────────
const Token = {
  get:    ()    => localStorage.getItem('_albda3_token'),
  set:    (t)   => localStorage.setItem('_albda3_token', t),
  clear:  ()    => localStorage.removeItem('_albda3_token'),
  headers: ()   => {
    const t = Token.get()
    return t ? { Authorization: `Bearer ${t}` } : {}
  }
}

// ── Base fetch wrapper ─────────────────────────
async function apiFetch(path, options = {}) {
  const url = `${API_BASE}${path}`

  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...Token.headers(),
      ...(options.headers || {}),
    },
  })

  const data = await res.json().catch(() => ({}))

  if (!res.ok) {
    throw Object.assign(new Error(data.error || `تعذر الاتصال بالخادم (HTTP ${res.status})`), {
      status: res.status,
      data,
    })
  }

  return data
}

// ── Multipart (for file uploads) ──────────────
async function apiUpload(path, formData) {
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: Token.headers(),   // No Content-Type — browser sets it with boundary
    body: formData,
  })

  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.error || `تعذر الرفع (HTTP ${res.status})`), { status: res.status, data })
  return data
}


// ── Shared transport layer (used by the standalone HTML portals) ──
// Token ownership remains with each portal; callers pass the current token
// so student, staff and parent sessions never overwrite one another.
async function sharedApiRequest(path, options = {}, config = {}) {
  const base = String(config.base || API_BASE).replace(/\/$/, '')
  const url = `${base}${path.startsWith('/') ? path : `/${path}`}`
  const headers = new Headers(options.headers || {})
  const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData
  if (!isForm && options.body != null && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const token = config.token || ''
  if (token && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`)
  let response
  try {
    response = await fetch(url, { ...options, headers })
  } catch (cause) {
    throw Object.assign(new Error('تعذر الاتصال بالخادم. تحقق من اتصال الإنترنت وحاول مرة أخرى.'), {
      cause, code: 'NETWORK_ERROR', status: 0,
    })
  }
  const contentType = response.headers.get('content-type') || ''
  let data
  if (contentType.includes('application/json')) {
    data = await response.json().catch(() => ({}))
  } else {
    const text = await response.text().catch(() => '')
    data = text ? { message: text.slice(0, 500) } : {}
  }
  if (!response.ok) {
    const message = data.error || data.message || `تعذر إتمام الطلب (HTTP ${response.status})`
    const error = Object.assign(new Error(message), { status: response.status, data, url })
    if (response.status === 401 && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('albda3:unauthorized', { detail: { path, status: 401 } }))
    }
    throw error
  }
  return data
}

// ════════════════════════════════════════════════
// AUTH
// ════════════════════════════════════════════════
const AuthAPI = {
  async register(payload) {
    return apiFetch('/auth/register', { method: 'POST', body: JSON.stringify(payload) })
  },

  async verify(verificationToken, code) {
    if (!verificationToken) throw new Error('جلسة التفعيل غير موجودة — أعد التسجيل')
    return apiFetch('/auth/verify', {
      method: 'POST',
      headers: { Authorization: `Bearer ${verificationToken}` },
      body: JSON.stringify({ code }),
    })
  },

  async login(email, password, deviceId) {
    const data = await apiFetch('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password, deviceId }),
    })
    if (data.token) Token.set(data.token)
    return data
  },

  async me() {
    return apiFetch('/auth/me')
  },

  async changePassword(oldPassword, newPassword) {
    return apiFetch('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ oldPassword, newPassword }),
    })
  },

  logout() {
    Token.clear()
    window.location.reload()
  }
}

// ════════════════════════════════════════════════
// VIDEOS
// ════════════════════════════════════════════════
const VideosAPI = {
  async list(stage) {
    const q = stage ? `?stage=${stage}` : ''
    return apiFetch(`/videos${q}`)
  },

  async getStreamUrl(videoId) {
    return apiFetch(`/videos/${videoId}/stream`)
  },

  async updateProgress(videoId, watchedSecs, completed = false) {
    return apiFetch(`/videos/${videoId}/progress`, {
      method: 'POST',
      body: JSON.stringify({ watchedSecs, completed }),
    })
  },

  // Admin
  async adminList() {
    return apiFetch('/videos/admin/all')
  },

  async adminUpload(file, { title, stage, section, order, isPaid, duration }) {
    const ext = String(file.name || '').split('.').pop().toLowerCase()
    const mimeByExt = { mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' }
    const contentType = mimeByExt[ext]
    if (!contentType) throw new Error('الصيغ المسموحة MP4 أو MOV أو WebM')
    const params = new URLSearchParams({ title, stage, order: String(order ?? 0), duration: String(duration ?? 0), isPaid: String(isPaid !== false) })
    if (section) params.set('section', section)
    const res = await fetch(`${API_BASE}/videos/admin/upload-stream?${params.toString()}`, {
      method: 'POST', headers: { ...Token.headers(), 'Content-Type': contentType }, body: file,
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw Object.assign(new Error(data.error || `فشل الرفع (HTTP ${res.status})`), { status: res.status, data })
    return data
  },

  async adminUpdate(id, patch) {
    return apiFetch(`/videos/admin/${id}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    })
  },

  async adminDelete(id) {
    return apiFetch(`/videos/admin/${id}`, { method: 'DELETE' })
  },
}

// ════════════════════════════════════════════════
// PAYMENTS
// ════════════════════════════════════════════════
const PaymentsAPI = {
  async myHistory() {
    return apiFetch('/payments/my')
  },

  async status() {
    return apiFetch('/payments/status')
  },

  async submit(receiptFile, phone) {
    const form = new FormData()
    form.append('receipt', receiptFile)
    form.append('phone', phone)
    return apiUpload('/payments/submit', form)
  },

  // Admin
  async adminList(status, month) {
    const params = new URLSearchParams()
    if (status) params.set('status', status)
    if (month)  params.set('month', month)
    return apiFetch(`/payments/admin/all?${params}`)
  },

  async adminAccept(id) {
    return apiFetch(`/payments/admin/${id}/accept`, { method: 'POST' })
  },

  async adminReject(id, note) {
    return apiFetch(`/payments/admin/${id}/reject`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    })
  },

  async getConfig() {
    return apiFetch('/payments/admin/config')
  },

  async updateConfig(patch) {
    return apiFetch('/payments/admin/config', {
      method: 'PUT',
      body: JSON.stringify(patch),
    })
  },
}

// ════════════════════════════════════════════════
// EXAMS
// ════════════════════════════════════════════════
const ExamsAPI = {
  async list() {
    return apiFetch('/exams')
  },

  async get(id) {
    return apiFetch(`/exams/${id}`)
  },

  async submit(id, answers) {
    return apiFetch(`/exams/${id}/submit`, {
      method: 'POST',
      body: JSON.stringify({ answers }),
    })
  },

  async myResults() {
    return apiFetch('/exams/results/my')
  },

  // Admin
  async adminCreate(payload) {
    return apiFetch('/exams/admin/create', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  async adminUpdate(id, patch) {
    return apiFetch(`/exams/admin/${id}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    })
  },

  async adminDelete(id) {
    return apiFetch(`/exams/admin/${id}`, { method: 'DELETE' })
  },

  async adminResults(examId) {
    const q = examId ? `?examId=${examId}` : ''
    return apiFetch(`/exams/admin/results${q}`)
  },
}

// ════════════════════════════════════════════════
// Q&A
// ════════════════════════════════════════════════
const QaAPI = {
  async myQuestions() {
    return apiFetch('/qa')
  },

  async ask({ text, videoId, imageFile, audioBlob }) {
    const form = new FormData()
    if (text)      form.append('text', text)
    if (videoId)   form.append('videoId', videoId)
    if (imageFile) form.append('image', imageFile)
    if (audioBlob) form.append('audio', audioBlob, 'question.webm')
    return apiUpload('/qa/ask', form)
  },

  // Admin
  async adminList(status = 'pending') {
    return apiFetch(`/qa/admin/all?status=${status}`)
  },

  async adminReply(id, { text, audioBlob, imageFile }) {
    const form = new FormData()
    if (text)      form.append('text', text)
    if (audioBlob) form.append('audio', audioBlob, 'reply.webm')
    if (imageFile) form.append('image', imageFile)
    return apiUpload(`/qa/admin/${id}/reply`, form)
  },

  async adminDelete(id) {
    return apiFetch(`/qa/admin/${id}`, { method: 'DELETE' })
  },
}

// ════════════════════════════════════════════════
// ADMIN
// ════════════════════════════════════════════════
const AdminAPI = {
  async users(stage) {
    const q = stage ? `?stage=${stage}` : ''
    return apiFetch(`/admin/users${q}`)
  },

  async getUser(id) {
    return apiFetch(`/admin/users/${id}`)
  },

  async deleteUser(id) {
    return apiFetch(`/admin/users/${id}`, { method: 'DELETE' })
  },

  async setSubscription(userId, paidMonth) {
    return apiFetch(`/admin/users/${userId}/subscription`, {
      method: 'PUT',
      body: JSON.stringify({ paidMonth }),
    })
  },

  async devices(status = 'pending') {
    return apiFetch(`/admin/devices?status=${status}`)
  },

  async approveDevice(id) {
    return apiFetch(`/admin/devices/${id}/approve`, { method: 'POST' })
  },

  async rejectDevice(id) {
    return apiFetch(`/admin/devices/${id}/reject`, { method: 'POST' })
  },

  async analytics() {
    return apiFetch('/admin/analytics')
  },

  async videoStats() {
    return apiFetch('/admin/analytics/videos')
  },

  async offers() {
    return apiFetch('/admin/offers')
  },

  async addOffer(payload) {
    return apiFetch('/admin/offers', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  async deleteOffer(id) {
    return apiFetch(`/admin/offers/${id}`, { method: 'DELETE' })
  },
}

// ── Polling for subscription status (student) ─
// بيفحص كل 10 ثواني لو المستر وافق على الاشتراك
let _paymentPoll = null
function startPaymentPolling(onApproved) {
  if (_paymentPoll) return
  _paymentPoll = setInterval(async () => {
    try {
      const { isPaid } = await PaymentsAPI.status()
      if (isPaid) {
        clearInterval(_paymentPoll)
        _paymentPoll = null
        onApproved()
      }
    } catch {}
  }, 10_000)
}

// ── Export all ────────────────────────────────
window.AlMbda3 = {
  request: sharedApiRequest,
  upload: (path, formData, config = {}) => sharedApiRequest(path, { method: 'POST', body: formData }, config),
  Token,
  Auth:     AuthAPI,
  Videos:   VideosAPI,
  Payments: PaymentsAPI,
  Exams:    ExamsAPI,
  Qa:       QaAPI,
  Admin:    AdminAPI,
  startPaymentPolling,
}

console.log('✅ AlMbda3 API Client loaded')
