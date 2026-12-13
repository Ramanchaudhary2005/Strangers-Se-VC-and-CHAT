import Human from '@vladmandic/human'

const human = new Human({
  modelBasePath: 'https://vladmandic.github.io/human/models/',
  face: { enabled: true, detector: { enabled: true }, description: { enabled: true } },
  body: { enabled: false }, hand: { enabled: false }, object: { enabled: false }, gesture: { enabled: false },
  cacheModels: true,
  filter: { enabled: false },
})
let ready: Promise<void> | null = null
self.onmessage = async (event: MessageEvent<{ id: number; bitmap: ImageBitmap }>) => {
  const { id, bitmap } = event.data
  try {
    ready ??= human.load()
    await ready
    const result = await human.detect(bitmap)
    const face = result.face[0]
    self.postMessage({ id, age: face?.age ?? null, gender: face?.gender ?? 'unknown', genderScore: face?.genderScore ?? 0 })
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : 'On-device estimate failed' })
  } finally { bitmap.close() }
}
