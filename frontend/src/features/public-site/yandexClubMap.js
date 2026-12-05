const apiKey = import.meta.env.VITE_YANDEX_MAPS_KEY;
let api;

function loadApi() {
  api ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const url = new URL('https://api-maps.yandex.ru/v3/');
    url.search = new URLSearchParams({ apikey: apiKey, lang: 'ru_RU' });
    script.src = url.href;

    const timer = window.setTimeout(() => fail(), 5000);
    function fail() {
      clearTimeout(timer);
      script.remove();
      reject(new Error('Yandex Maps API unavailable'));
    }

    script.onerror = fail;
    script.onload = () => {
      if (!window.ymaps3) {
        fail();
        return;
      }
      window.ymaps3.ready.then(() => {
        clearTimeout(timer);
        resolve(window.ymaps3);
      }, fail);
    };
    document.head.append(script);
  });
  return api;
}

export async function connectYandexMap(host, club, label, active) {
  if (!apiKey) return null;
  const { YMap, YMapDefaultSchemeLayer, YMapDefaultFeaturesLayer, YMapMarker } = await loadApi();
  if (!active()) return null;

  const [latitude, longitude] = club;
  const marker = [longitude, latitude];
  const camera = { tilt: (32 * Math.PI) / 180, azimuth: 0 };
  const location = () => ({
    center: [longitude - (host.clientWidth > 700 ? 0.0017 : 0), latitude],
    zoom: 17.4,
  });
  const map = new YMap(host, {
    location: location(),
    camera,
    theme: 'dark',
    mode: 'vector',
  });

  try {
    map.setBehaviors(map.behaviors.filter((behavior) => behavior !== 'scrollZoom'));
    map.addChild(new YMapDefaultSchemeLayer());
    map.addChild(new YMapDefaultFeaturesLayer());
    label.classList.add('yandex-pin');
    map.addChild(new YMapMarker({ coordinates: marker }, label));
  } catch (error) {
    map.destroy();
    throw error;
  }

  return {
    zoom: (step) => map.setLocation({ zoom: map.zoom + step, duration: 220 }),
    recenter: () => {
      map.setLocation({ ...location(), duration: 250 });
      map.setCamera(camera);
    },
    remove: () => map.destroy(),
  };
}
