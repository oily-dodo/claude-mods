ObjC.import('AppKit'); ObjC.import('CoreMedia'); ObjC.import('AVFoundation')
const cls = name => $.NSClassFromString(name)
function run(argv) {
  const [path, out, start, end, step] = argv
  const asset = cls('AVURLAsset').URLAssetWithURLOptions($.NSURL.fileURLWithPath(path), $())
  const dur = $.CMTimeGetSeconds(asset.duration)
  const gen = cls('AVAssetImageGenerator').assetImageGeneratorWithAsset(asset)
  gen.requestedTimeToleranceBefore = $.kCMTimeZero
  gen.requestedTimeToleranceAfter = $.kCMTimeZero
  gen.maximumSize = $.CGSizeMake(1000, 1000)
  let i = 0
  for (let t = +start; t <= Math.min(+end, dur); t += +step, i++) {
    const cg = gen.copyCGImageAtTimeActualTimeError($.CMTimeMakeWithSeconds(t, 600), null, null)
    if (!cg) continue
    const rep = $.NSBitmapImageRep.alloc.initWithCGImage(cg)
    const data = rep.representationUsingTypeProperties($.NSBitmapImageFileTypeJPEG, $({}))
    data.writeToFileAtomically(out + '/f' + String(i).padStart(4, '0') + '_' + t.toFixed(2) + '.jpg', true)
  }
  return 'duration ' + dur
}
