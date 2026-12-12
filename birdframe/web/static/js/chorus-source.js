// The public build binds this interface to its static archive instead.
import {cachedApi, clearCache} from './core.js';

export const loadCalendar = () => cachedApi('/api/almanac', 60000);
export const loadPeriod = days => cachedApi('/api/atlas?days=' + days, 60000);
export const savedDay = day => cachedApi('/api/journal/' + day, 90000);
export const recorderTime = () => cachedApi('/api/now', 5000);
export const resetCalendar = () => clearCache('/api/almanac');
export const clockAction = 'This hour';
