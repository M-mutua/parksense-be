export type BayStatus = 'free' | 'reserved' | 'occupied'
export type TicketStatus = 'issued' | 'reserved' | 'parked' | 'exited' | 'paid' | 'expired'

export type PaymentStatus = 'pending' | 'success' | 'failed'

export interface Location {
  id: string
  name: string
  type: 'mall' | 'supermarket' | 'airport'
  city: string
  free_minutes: number
  rate_per_hour_kes: number
  reserve_timeout_minutes: number
}

export interface BayStatusRecord {
  bay_id: string
  location_id: string
  label: string
  status: BayStatus
  reserved_until: string | null
  free_period_ends_at: string | null
  sensor_id?: string | null
  sensor_offline?: boolean
}

export interface Ticket {
  ticket_id: string
  ticket_no: string
  location_id: string
  bay_id: string | null
  bay_label: string | null
  status: TicketStatus
  entered_at: string
  reserved_until: string | null
  parked_at: string | null
  exited_at: string | null
  amount_kes: number | null
  payment_status: PaymentStatus | null
}

export interface ParkingApi {
  listLocations(): Promise<Location[]>
  listBayStatus(locationId: string): Promise<BayStatusRecord[]>
  issueTicket(locationId: string): Promise<Pick<Ticket, 'ticket_id' | 'ticket_no'>>
  reserveBay(ticketId: string, bayId: string): Promise<string>
  getTicket(ticketId: string): Promise<Ticket>
  /** Closes an exited ticket with nothing to pay. Returns true if it was closed. */
  settleFreeExit(ticketId: string): Promise<boolean>
  /** Sends the M-Pesa prompt to the driver's phone. */
  startPayment(ticketId: string, phone: string): Promise<number>
  /** Asks the server to re-check a pending payment with PayHero. */
  checkPayment(ticketId: string): Promise<PaymentStatus | null>
  reset(): Promise<void>
}
