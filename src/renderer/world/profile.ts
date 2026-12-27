/** Half the width of the road, metres. */
export const HALF = 3.9;

/** The road and its shoulders seen from the end: metres right of the middle, and height. A slight crown sheds the rain. */
export const PROFILE = [
  { o: -HALF - 5, dz: -1.7 }, { o: -HALF - 1.6, dz: -0.24 }, { o: -HALF, dz: -0.035 }, { o: -HALF / 2, dz: -0.008 }, { o: 0, dz: 0 },
  { o: HALF / 2, dz: -0.008 }, { o: HALF, dz: -0.035 }, { o: HALF + 1.6, dz: -0.24 }, { o: HALF + 5, dz: -1.7 },
];
