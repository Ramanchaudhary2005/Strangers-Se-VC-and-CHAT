export const DEFAULT_VIDEO_MAX_BITRATE = 750_000

export async function capVideoSenderBitrate(sender: RTCRtpSender, maxBitrate = DEFAULT_VIDEO_MAX_BITRATE) {
  if (sender.track?.kind !== 'video' || typeof sender.setParameters !== 'function') return
  try {
    const parameters = sender.getParameters()
    const encodings = parameters.encodings?.length ? parameters.encodings : [{}]
    parameters.encodings = encodings.map((encoding) => ({
      ...encoding,
      maxBitrate: Math.min(encoding.maxBitrate ?? maxBitrate, maxBitrate),
    }))
    await sender.setParameters(parameters)
  } catch {
    // Browsers can reject parameter changes before the sender is negotiated.
  }
}
