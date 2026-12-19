// Where Jeff's room (pixel/router-room.ts) is on the floor plan, in metres (shared/layout.ts), on its own
// so the 3D view (office3d/router.ts) builds it in the same place without the 2D view's drawing and styles.

/** The room on the floor plan, in meters (shared/layout.ts): open floor between the design studio and the lounge. */
export const ROUTER_ROOM = { minX: 3.8, maxX: 9.2, minZ: -4.4, maxZ: 0.4 } as const;
/** Where he sits, from the room's north-west corner: a little west of its middle, his back to the north wall (m). */
export const ROUTER_SEAT = { across: 0.42, back: 1.7 } as const;
