// Данные курорта «Речной Остров», точные координаты на якоре 576×1024 и AI-промпты.

export const STAGE_WIDTH = 576;
export const STAGE_HEIGHT = 1024;
export const ANCHOR_IMAGE_URL = './assets/anchor.jpg';
export const DEFAULT_IDLE_URL = './assets/videos/idle_loop.mp4';

export const PROPERTIES = [
  {
    id: 'chalet_1',
    keyNum: '1',
    badge: 'У моста',
    name: 'Шале №1 · У Моста',
    shortName: 'Шале №1',
    tagline: 'Приватный дом у южного арочного моста с террасой над рекой',
    pricePerNight: 18500,
    unitLabel: 'ночь',
    maxGuests: 4,
    areaM2: 68,
    rating: '4.98',
    reviews: 64,
    view: 'Река и южный мост',
    pin: { x: 192, y: 717 },
    // Полигон крыши и террасы в координатах 576×1024
    polygon: '146,662 246,662 252,718 242,764 148,764 138,722',
    labelOffset: { dx: 0, dy: -66 },
    amenities: [
      'Панорамная терраса',
      'Купель фурако',
      'Дровяной камин',
      'Тёплые полы',
      'Wi-Fi Starlink',
      'Кофемашина',
    ],
    description:
      'Самое фотогеничное шале полуострова: прямой выход к южному деревянному мосту на остров, уединённая обеденная терраса с видом на бирюзовый канал и шум горной реки слева.',
    videos: {
      flyIn: './assets/videos/flyin_chalet_1.mp4',
      houseIdle: './assets/videos/house_idle_chalet_1.mp4',
      flyOut: './assets/videos/flyout_chalet_1.mp4',
    },
    aiPromptFlyIn:
      'Use this image as the starting frame. In a single continuous unbroken shot: keep the aerial camera completely still for the first 0.3s while the left mountain river flows downward and trees sway slightly. Then execute a silky-smooth drone push-in directly toward the bottom-most wooden chalet with the brown pitched roof next to the lower arched footbridge. Finish centered smoothly over its roof and outdoor dining terrace. Exact same daylight and color grading, no cuts.',
  },
  {
    id: 'chalet_2',
    keyNum: '2',
    badge: '★ Ваше AI-видео',
    name: 'Шале №2 · A-Frame · AI-пролёт',
    shortName: 'Шале №2 ★',
    tagline: 'Реальный FPV-пролёт из неба прямо через веранду внутрь деревянной спальни',
    pricePerNight: 21000,
    unitLabel: 'ночь',
    maxGuests: 6,
    areaM2: 82,
    rating: '4.95',
    reviews: 49,
    view: 'Скала и центральный канал',
    pin: { x: 224, y: 568 },
    polygon: '176,522 268,522 279,574 270,610 176,610 170,564',
    labelOffset: { dx: 0, dy: -58 },
    holdOnArrival: true,
    rawFlyIn: './assets/videos/raw_flyin_chalet_2.mp4',
    frontPhoto: './assets/chalet_2_front.jpg',
    interiorPhoto: './assets/chalet_2_bedroom.jpg',
    endFrame9x16: './assets/chalet_2_endframe_9x16.jpg',
    amenities: [
      'A-Frame 2 этажа',
      'Панорамный фасад',
      'Деревянная веранда',
      'Вид на скалу и канал',
      'Тёплые полы',
      'Wi-Fi Starlink',
    ],
    description:
      'Подключены два ваших реальных AI-видео: статичный живой фон с рекой и настоящий 3D-пролёт дрона к крыльцу A-Frame и прямо внутрь спальни из бруса. В конце ролика камера фиксируется внутри дома.',
    videos: {
      flyIn: './assets/videos/flyin_chalet_2.mp4',
      houseIdle: './assets/videos/house_idle_chalet_2.mp4',
      flyOut: './assets/videos/flyout_chalet_2.mp4',
    },
    aiPromptFlyIn:
      'FIRST FRAME: anchor_from_idle.png (frame #0 extracted from your generated idle.mp4).\nLAST FRAME: chalet_2_endframe_9x16.jpg (9:16 crop of the real A-frame facade).\n\nPrompt: Use the first image as the exact starting frame and the second image as the exact final frame. In a single continuous unbroken FPV/cinema drone shot with NO cuts: hold completely still for the first 0.3 seconds while the left mountain river flows downward and trees sway slightly. Then smoothly accelerate forward, descend toward the middle brown-roofed chalet, gracefully pitch the gimbal up and swing smoothly down onto the wooden porch entrance of the A-frame cabin, arriving seamlessly at the exact frontal composition of the second image showing the brown hexagonal-shingle A-frame roof, triangular panoramic windows, timber deck railings, and sunlit rock cliff behind. Consistent natural daylight, zero exposure flicker, no morphing or extra buildings.',
  },
  {
    id: 'chalet_3',
    keyNum: '3',
    badge: 'Тишина',
    name: 'Шале №3 · Тихая Заводь',
    shortName: 'Шале №3',
    tagline: 'Уединённый семейный дом у северного моста с гриль-зоной',
    pricePerNight: 24000,
    unitLabel: 'ночь',
    maxGuests: 6,
    areaM2: 94,
    rating: '5.00',
    reviews: 37,
    view: 'Северный мост и скальный склон',
    pin: { x: 232, y: 429 },
    polygon: '184,380 278,380 286,434 278,478 186,478 178,428',
    labelOffset: { dx: 0, dy: -58 },
    amenities: [
      '94 м² премиум',
      'Гриль-терраса',
      'Две спальни',
      'Сауна в доме',
      'Халаты и тапочки',
      'Ранний заезд',
    ],
    description:
      'Самое уединённое шале с выходом на набережную и к северному арочному мостику. Внутри — финская сауна с панорамным окном, просторная гостиная и авторская керамика.',
    videos: {
      flyIn: './assets/videos/flyin_chalet_3.mp4',
      houseIdle: './assets/videos/house_idle_chalet_3.mp4',
      flyOut: './assets/videos/flyout_chalet_3.mp4',
    },
    aiPromptFlyIn:
      'Use this image as the starting frame. Keep camera locked for 0.3s while river rapids flow and canopy sways. Then smoothly fly the drone closer to the upper wooden chalet with brown roof and skylights beside the northern arched wooden footbridge. Settle into a calm hover centered on the house and terrace. Unbroken continuous shot, matching daylight.',
  },
  {
    id: 'pavilion',
    keyNum: '4',
    badge: 'Для событий',
    name: 'Островной Павильон и 5 Беседок',
    shortName: 'Павильон',
    tagline: 'Приватный остров со сценой, лужайкой и пятью беседками у воды',
    pricePerNight: 35000,
    unitLabel: 'день',
    maxGuests: 25,
    areaM2: 320,
    rating: '4.97',
    reviews: 21,
    view: 'Круговой вид 360° на остров',
    pin: { x: 419, y: 356 },
    polygon: '358,320 480,320 484,368 476,392 362,392 356,364',
    labelOffset: { dx: 0, dy: -46 },
    amenities: [
      'Сцена-павильон',
      '5 беседок у воды',
      'Звук и свет',
      'Кейтеринг-зона',
      '3 моста на остров',
      'Лаунж-лужайка',
    ],
    description:
      'Весь центральный остров в вашем распоряжении: крытая деревянная сцена, просторная площадь для камерных ужинов, ретритов или свадеб и 5 уютных беседок по берегам канала.',
    videos: {
      flyIn: './assets/videos/flyin_pavilion.mp4',
      houseIdle: './assets/videos/house_idle_pavilion.mp4',
      flyOut: './assets/videos/flyout_pavilion.mp4',
    },
    aiPromptFlyIn:
      'Use this image as the starting frame. Keep aerial camera static for 0.3s while river flows. Then fly the drone smoothly toward the large wooden stage pavilion with brown roof at the north end of the manicured green island surrounded by small gazebos and curved pathways. Settle cleanly above the pavilion plaza. Continuous single shot, zero lighting shift.',
  },
];

export const ADDONS = [
  { id: 'banya', name: 'Баня на дровах (3 часа)', price: 6500 },
  { id: 'breakfast', name: 'Фермерский завтрак на террасе', price: 2400 },
  { id: 'sup', name: 'Прокат 2 сап-бордов по каналу', price: 3200 },
];

export const IDLE_AI_PROMPT =
  'Use this image as both the starting frame and the final frame for a seamless loop. Locked-off static aerial drone camera on a tripod in the sky: ZERO camera movement, zero pan, zero zoom, zero tilt. Only natural environment motion moves subtly: the turquoise mountain river on the left flows steadily downward with white rapids, gentle ripples shimmer across the calm emerald canal in the center, and lush green tree canopies sway slightly in a soft breeze. Buildings, roofs, bridges, and stone pathways stay completely rigid and unchanged. Single continuous unbroken shot, photorealistic daylight.';

export const FFMPEG_NORMALIZE_CMD = `ffmpeg -i input_ai.mp4 \\
  -vf "scale=576:1024:force_original_aspect_ratio=increase,crop=576:1024,fps=30,format=yuv420p" \\
  -c:v libx264 -preset slow -crf 20 -g 15 -keyint_min 15 \\
  -movflags +faststart -an output_ready.mp4`;

export function getPropertyById(id) {
  return PROPERTIES.find((p) => p.id === id) || null;
}

export function formatRub(amount) {
  return `${Math.round(amount).toLocaleString('ru-RU')} ₽`;
}
