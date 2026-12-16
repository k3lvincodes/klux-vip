import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const supabaseUrl = Deno.env.get('SUPABASE_URL')
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
const diditApiKey = Deno.env.get('DIDIT_API_KEY')
const diditClientId = Deno.env.get('DIDIT_CLIENT_ID')
const diditClientSecret = Deno.env.get('DIDIT_CLIENT_SECRET')

const supabase = supabaseUrl && supabaseServiceKey ? createClient(supabaseUrl, supabaseServiceKey) : null
const rawAllowedOrigins = (Deno.env.get('ALLOWED_ORIGIN') || '*')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean)

function resolveAllowedOrigin(req: Request): string {
  if (rawAllowedOrigins.includes('*')) return '*'
  const reqOrigin = req.headers.get('origin')?.trim()
  if (reqOrigin && rawAllowedOrigins.includes(reqOrigin)) return reqOrigin
  return rawAllowedOrigins[0] || '*'
}

async function getOAuthToken(): Promise<string | null> {
  if (!diditClientId || !diditClientSecret) return null
  try {
    const body = new URLSearchParams()
    body.set('grant_type', 'client_credentials')
    body.set('client_id', diditClientId)
    body.set('client_secret', diditClientSecret)

    const res = await fetch('https://apx.didit.me/auth/v2/token/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    })

    if (!res.ok) return null
    const data = await res.json()
    return data.access_token || null
  } catch {
    return null
  }
}

Deno.serve(async (req) => {
  const allowedOrigin = resolveAllowedOrigin(req)
  if (req.method === 'OPTIONS') {
    return new Response('ok', {
      headers: {
        'Access-Control-Allow-Origin': allowedOrigin,
        'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
        'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
      },
    })
  }

  try {
    if (!supabase) {
      return new Response(
        JSON.stringify({ error: 'Server configuration error' }),
        { status: 500, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': allowedOrigin } },
      )
    }

    const authHeader = req.headers.get('Authorization')
    const token = authHeader?.replace(/^Bearer\s+/i, '').trim()
    if (!token) {
      return new Response(
        JSON.stringify({ error: 'Unauthorized' }),
        { status: 401, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': allowedOrigin } },
      )
    }

    const { data: { user }, error: authError } = await supabase.auth.getUser(token)
    if (authError || !user) {
      return new Response(
        JSON.stringify({ error: 'Unauthorized' }),
        { status: 401, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': allowedOrigin } },
      )
    }

    const { session_id } = await req.json()

    if (!session_id || typeof session_id !== 'string') {
      return new Response(
        JSON.stringify({ error: 'Missing session_id' }),
        { status: 400, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': allowedOrigin } },
      )
    }

    const [{ data: callerProfile }, { data: docRecord }] = await Promise.all([
      supabase.from('profiles').select('is_super_admin').eq('id', user.id).maybeSingle(),
      supabase.from('driver_documents').select('driver_id').eq('file_url', `didit://${session_id}`).maybeSingle(),
    ])

    const isAdmin = callerProfile?.is_super_admin === true
    const driverId = docRecord?.driver_id || null
    if (!isAdmin && driverId !== user.id) {
      return new Response(
        JSON.stringify({ error: 'Forbidden' }),
        { status: 403, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': allowedOrigin } },
      )
    }

    if (!diditApiKey && (!diditClientId || !diditClientSecret)) {
      return new Response(
        JSON.stringify({ error: 'Didit credentials are not configured on server' }),
        { status: 500, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': allowedOrigin } },
      )
    }

    // 1. Primary approach: Use Didit API Key on /v3/session/{session_id}/decision/
    let decisionRes: Response | null = null
    if (diditApiKey) {
      decisionRes = await fetch(`https://verification.didit.me/v3/session/${encodeURIComponent(session_id)}/decision/`, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': diditApiKey,
        },
      })
    }

    // 2. Secondary approach: If API key missing/rejected and OAuth credentials exist, try OAuth
    if ((!decisionRes || !decisionRes.ok) && diditClientId && diditClientSecret) {
      const oauthToken = await getOAuthToken()
      if (oauthToken) {
        decisionRes = await fetch(`https://verification.didit.me/v3/session/${encodeURIComponent(session_id)}/decision/`, {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${oauthToken}`,
          },
        })
      }
    }

    if (!decisionRes || !decisionRes.ok) {
      const errorText = decisionRes ? await decisionRes.text() : 'No Didit response'
      return new Response(
        JSON.stringify({ error: 'Failed to fetch session decision from Didit', details: errorText }),
        { status: decisionRes?.status ?? 502, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': allowedOrigin } },
      )
    }

    const decisionData = await decisionRes.json()

    return new Response(
      JSON.stringify({
        session: decisionData,
        driver_id: driverId,
      }),
      { headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': allowedOrigin } },
    )
  } catch (error) {
    return new Response(
      JSON.stringify({ error: 'Didit lookup failed', details: error instanceof Error ? error.message : String(error) }),
      { status: 500, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': allowedOrigin } },
    )
  }
})
