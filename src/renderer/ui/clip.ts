import { BufferTarget, CanvasSource, getFirstEncodableVideoCodec, Mp4OutputFormat, Output } from 'mediabunny';

export const CLIP = { width: 1920, height: 1080, fps: 30 };
const BITRATE = 14e6;

/**
 * Makes an MP4 file one picture at a time, so it runs smoothly however long each picture takes to draw.
 * `draw` puts picture `i` on the canvas. Null when it was cancelled.
 */
export async function makeClip(canvas: HTMLCanvasElement, frames: number, draw: (i: number) => void,
  cancelled: () => boolean): Promise<Uint8Array | null> {
  const { width, height } = canvas;
  // H.264 plays everywhere. The others are for a PC that cannot make it.
  const codec = await getFirstEncodableVideoCodec(['avc', 'vp9', 'av1'], { width, height, bitrate: BITRATE });
  if (!codec) throw new Error('This PC cannot make video files.');
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  const source = new CanvasSource(canvas, { codec, bitrate: BITRATE, keyFrameInterval: 2 });
  output.addVideoTrack(source, { frameRate: CLIP.fps });
  await output.start();
  try {
    for (let i = 0; i < frames; i++) {
      if (cancelled()) { await output.cancel(); return null; }
      draw(i);
      await source.add(i / CLIP.fps, 1 / CLIP.fps);
      await new Promise((done) => { setTimeout(done); }); // lets the window answer clicks
    }
    await output.finalize();
  } catch (e) {
    if (output.state !== 'finalized') await output.cancel().catch(() => {});
    throw e;
  }
  return new Uint8Array(target.buffer!);
}
