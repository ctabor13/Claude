import {
  Apple, Baby, Beef, BookOpen, Cake, Coffee, Cookie, Croissant, Egg, Fish, Flame, Heart, Leaf,
  Moon, PartyPopper, Pizza, Salad, Sandwich, Snowflake, Soup, Sparkles, Star, Sun, Timer, Users,
  UtensilsCrossed, Wheat, Wine, Zap, Clock, IceCreamCone, Drumstick, Carrot, CookingPot, Package, type LucideIcon,
} from 'lucide-react'

// Curated set: importing lucide's whole icon map would bloat the bundle.
export const COLLECTION_ICONS: Record<string, LucideIcon> = {
  BookOpen, Zap, Leaf, Cake, Soup, Flame, Sun, Heart, Users, Clock, Coffee, Cookie, Croissant, Egg,
  Fish, Beef, Drumstick, Carrot, Salad, Pizza, Sandwich, Wheat, Wine, Moon, Snowflake, Sparkles, Star,
  Timer, PartyPopper, Apple, Baby, IceCreamCone, CookingPot, UtensilsCrossed, Package,
}

export const COLLECTION_COLORS = [
  '#ef5130', '#f08a24', '#e7b416', '#5f9e3d', '#1f7a5a', '#2a8fa3', '#3a63c9', '#6b4fc4', '#b4448f', '#d64560', '#7a5c45', '#3d3d3d',
]

export function CollectionIcon({ name, size = 20, strokeWidth = 2 }: { name?: string; size?: number; strokeWidth?: number }) {
  const Icon = (name && COLLECTION_ICONS[name]) || BookOpen
  return <Icon size={size} strokeWidth={strokeWidth} />
}
