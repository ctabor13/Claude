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
  '#9d7fff', '#6f8cff', '#4fc3ee', '#3fcfa6', '#9ccc65', '#f2c879', '#f0a35e', '#ff8a7a', '#ff7ab8', '#c879ff', '#8f93b8', '#5d4b9e',
]

export function CollectionIcon({ name, size = 20, strokeWidth = 2 }: { name?: string; size?: number; strokeWidth?: number }) {
  const Icon = (name && COLLECTION_ICONS[name]) || BookOpen
  return <Icon size={size} strokeWidth={strokeWidth} />
}
