/**
 * Picks the account implementation: Firebase Auth when configured, otherwise
 * browser-local accounts (preview mode).
 */
import * as fb from './auth.firebase';
import * as local from './auth.local';
import { firebaseEnabled } from './firebase';

const impl = firebaseEnabled ? fb : local;

export type { RegisterInput } from './auth.local';
export { DEMO, defaultLoyalty } from './auth.local';
export const AUTH_MODE: 'firebase' | 'local' = firebaseEnabled ? 'firebase' : 'local';
export const registerRestaurant = impl.registerRestaurant;
export const login = impl.login;
export const logout = impl.logout;
export const currentUser = impl.currentUser;
export const createStaff = impl.createStaff;
/** Local: sets the password. Firebase: emails the staff member a reset link (password is ignored). */
export const resetStaffPassword: (userId: string, password?: string) => Promise<void> =
  firebaseEnabled ? fb.resetStaffPassword : (id, p) => local.resetStaffPassword(id, p ?? '');
export const changePassword = impl.changePassword;
export const openDemo = impl.openDemo;
