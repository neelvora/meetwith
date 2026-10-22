'use client'

import { Clock, Video, Phone, MapPin, Package, Timer } from 'lucide-react'
import { Card, CardContent } from '@/components/ui'
import { describeServicePrice } from '@/lib/payments/price'
import { describePublicLocation } from '@/lib/location'
import type { EventType } from './BookingClient'

// Color name to hex mapping (matches EventTypesClient.tsx)
const COLOR_MAP: Record<string, string> = {
  violet: '#8b5cf6',
  emerald: '#10b981',
  blue: '#3b82f6',
  orange: '#f97316',
  pink: '#ec4899',
}

function getColorValue(colorName: string): string {
  return COLOR_MAP[colorName] || COLOR_MAP.violet
}

export function LocationIcon({ locationType, className }: { locationType?: string | null; className?: string }) {
  if (locationType === 'phone') return <Phone className={className} />
  if (locationType === 'in_person' || locationType === 'custom') return <MapPin className={className} />
  return <Video className={className} />
}

interface EventTypeCardProps {
  eventType: EventType
  onSelect: (eventType: EventType) => void
}

export default function EventTypeCard({ eventType, onSelect }: EventTypeCardProps) {
  const price = describeServicePrice(eventType)

  return (
    <Card
      variant="glass"
      className="hover:border-violet-500/50 transition-all cursor-pointer group"
      onClick={() => onSelect(eventType)}
      data-testid="event-type-card"
    >
      <CardContent className="p-5">
        <div className="flex items-start gap-4">
          <div
            className="w-1.5 h-full min-h-[50px] rounded-full"
            style={{ backgroundColor: getColorValue(eventType.color) }}
          />
          <div className="flex-1">
            <h2 className="text-lg font-semibold text-white group-hover:text-violet-400 transition-colors">
              {eventType.name}
            </h2>
            <p className="text-gray-400 text-sm mt-1 mb-3">{eventType.description}</p>
            {price && (
              <div className="mb-3 space-y-1 text-sm">
                <p className="text-white font-semibold" data-testid="service-price">
                  {price}
                </p>
                {eventType.deliverable && (
                  <p className="flex items-start gap-2 text-gray-300">
                    <Package className="w-4 h-4 mt-0.5 shrink-0" />
                    <span>{eventType.deliverable}</span>
                  </p>
                )}
                {eventType.deliveryTime && (
                  <p className="flex items-center gap-2 text-gray-400">
                    <Timer className="w-4 h-4 shrink-0" />
                    <span>Delivered in {eventType.deliveryTime}</span>
                  </p>
                )}
              </div>
            )}
            <div className="flex items-center gap-4 text-sm text-gray-500">
              <span className="flex items-center gap-1">
                <Clock className="w-4 h-4" />
                {eventType.duration} min
              </span>
              <span className="flex items-center gap-1">
                <LocationIcon locationType={eventType.locationType} className="w-4 h-4" />
                {describePublicLocation(eventType.locationType, eventType.locationValue)}
              </span>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
