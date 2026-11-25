import { useOutletContext } from 'react-router-dom';
import type { Restaurant, RestaurantData, SessionUser } from '../../lib/types';

export interface AppCtx {
  user: SessionUser;
  restaurant: Restaurant;
  data: RestaurantData;
  /** Run a domain mutation against this restaurant's data. */
  mutate: <T>(fn: (d: RestaurantData) => T) => Promise<T>;
  can: (...roles: SessionUser['role'][]) => boolean;
}

export const useApp = () => useOutletContext<AppCtx>();
