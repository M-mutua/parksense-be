import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { appConfig } from '../config'
import type { BayStatusRecord, Location, ParkingApi, Ticket } from '../domain/types'

export class BackendOperationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BackendOperationError'
  }
}

function requireConfig() {
  if (!appConfig.supabaseUrl || !appConfig.supabasePublishableKey) {
    throw new BackendOperationError('The production backend is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to the frontend environment.')
  }
}

function unwrapRpc<T>(data: T | T[] | null, operation: string): T {
  const value = Array.isArray(data) ? data[0] : data
  if (value === null || value === undefined) throw new BackendOperationError(`${operation} returned no data.`)
  return value as T
}

function backendError(error: { message?: string } | null, fallback: string): BackendOperationError {
  const message = error?.message ?? ''
  if (message.includes('Bay already taken')) return new BackendOperationError('That bay was just reserved by another driver. Choose another available bay.')
  if (message.includes('Cannot reserve this bay')) return new BackendOperationError('That bay is no longer available. Refresh availability and choose another bay.')
  if (message.includes('Failed to fetch') || message.includes('NetworkError')) return new BackendOperationError('We could not reach the parking service. Check your connection and try again.')
  return new BackendOperationError(fallback)
}

class SupabaseParkingApi implements ParkingApi {
  constructor(private readonly client: SupabaseClient) {}

  async listLocations(): Promise<Location[]> {
    const { data, error } = await this.client
      .from('locations')
      .select('id, name, type, city, free_minutes, rate_per_hour_kes, reserve_timeout_minutes')
      .order('name')
    if (error) throw backendError(error, 'Parking locations could not be loaded. Please try again.')
    return data as Location[]
  }

  async listBayStatus(locationId: string): Promise<BayStatusRecord[]> {
    const { data, error } = await this.client
      .from('bay_status')
      .select('bay_id, location_id, label, status, reserved_until, free_period_ends_at')
      .eq('location_id', locationId)
      .order('label')
    if (error) throw backendError(error, 'Availability is temporarily unavailable. Please try again.')
    return data as BayStatusRecord[]
  }

  async issueTicket(locationId: string): Promise<Pick<Ticket, 'ticket_id' | 'ticket_no'>> {
    const { data, error } = await this.client.rpc('issue_ticket', { p_location_id: locationId })
    if (error) throw backendError(error, 'We could not create a parking ticket. Please try again.')
    const ticket = unwrapRpc<{ ticket_id: string; ticket_no: string }>(data, 'Ticket creation')
    return { ticket_id: ticket.ticket_id, ticket_no: ticket.ticket_no }
  }

  async reserveBay(ticketId: string, bayId: string): Promise<string> {
    const { data, error } = await this.client.rpc('reserve_bay', { p_ticket_id: ticketId, p_bay_id: bayId })
    if (error) throw backendError(error, 'We could not reserve that bay. Please refresh availability and try again.')
    return unwrapRpc<string>(data, 'Bay reservation')
  }

  async getTicket(): Promise<Ticket> {
    throw new BackendOperationError('Ticket status is not available from the production backend yet.')
  }

  async calculateCharge(): Promise<number> {
    throw new BackendOperationError('Charge calculation is not available from the production backend yet.')
  }

  async startPayment(): Promise<void> {
    throw new BackendOperationError('M-Pesa payment is not available from the production backend yet.')
  }

  async reset(): Promise<void> {
    throw new BackendOperationError('Starting a new session does not require a backend reset.')
  }
}

export function createApi(): ParkingApi {
  requireConfig()
  return new SupabaseParkingApi(createClient(appConfig.supabaseUrl, appConfig.supabasePublishableKey))
}
