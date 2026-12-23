import {
  Beer,
  Cigarette,
  Crosshair,
  Link2,
  Pill,
  Search,
  Smartphone,
  Syringe,
  Wrench,
  Zap,
} from 'lucide-react';
import type { ItemId } from '../game/types';

export function ItemIcon({ id, className = 'w-4 h-4' }: { id: ItemId; className?: string }) {
  switch (id) {
    case 'magnifying_glass':
      return <Search className={className} />;
    case 'cigarettes':
      return <Cigarette className={className} />;
    case 'beer':
      return <Beer className={className} />;
    case 'handcuffs':
      return <Link2 className={className} />;
    case 'handsaw':
      return <Wrench className={className} />;
    case 'inverter':
      return <Zap className={className} />;
    case 'burner_phone':
      return <Smartphone className={className} />;
    case 'adrenaline':
      return <Syringe className={className} />;
    case 'expired_medicine':
      return <Pill className={className} />;
    default:
      return <Crosshair className={className} />;
  }
}
