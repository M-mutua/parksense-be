import { adminClient, corsHeaders, isUuid, json, reconcilePayment } from '../_shared/payhero.ts'

/** Polling fallback: if the webhook is late or lost, ask PayHero directly. */
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const body = await req.json().catch(() => null)
  if (!isUuid(body?.ticket_id)) return json({ error: 'Invalid ticket.' }, 400)

  const db = adminClient()
  const { data: payment } = await db
    .from('payments')
    .select('id, status')
    .eq('ticket_id', body.ticket_id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (!payment) return json({ payment_status: null })

  try {
    return json({ payment_status: await reconcilePayment(db, payment.id) })
  } catch (_error) {
    return json({ payment_status: payment.status })
  }
})
