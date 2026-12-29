// How big a picture is drawn: 1 is its own size, and "fit" is whatever shows
// all of it without making a small one bigger.
export interface Box { w: number; h: number }

const LEAST = 0.05, MOST = 16;

export const fitOf = (picture: Box, room: Box): number =>
  (picture.w > 0 && picture.h > 0 && room.w > 0 && room.h > 0
    ? Math.min(1, room.w / picture.w, room.h / picture.h) : 1);

// A huge picture can fit at less than the least, and has to get back there.
export const held = (zoom: number, fit: number): number => Math.min(MOST, Math.max(Math.min(LEAST, fit), zoom));

// A notch of a wheel is about 100, and a touchpad sends many small ones.
export const wheeled = (zoom: number, delta: number): number => zoom * Math.exp(-Math.max(-200, Math.min(200, delta)) * 0.002);
