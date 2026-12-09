<div align="center">

<img src="./docs/assets/banner.svg" alt="Lumina Reader Banner" width="100%" />

<br />

[![Build Android APK](https://github.com/ZurielGR415/Reader/actions/workflows/build-apk.yml/badge.svg)](https://github.com/ZurielGR415/Reader/actions/workflows/build-apk.yml)
![React](https://img.shields.io/badge/React-19-1f1e1c?style=flat&logo=react&logoColor=cfa070)
![TypeScript](https://img.shields.io/badge/TypeScript-Strict-1f1e1c?style=flat&logo=typescript&logoColor=cfa070)
![Vite](https://img.shields.io/badge/Vite-8-1f1e1c?style=flat&logo=vite&logoColor=cfa070)
![Tailwind CSS](https://img.shields.io/badge/Tailwind-v4-1f1e1c?style=flat&logo=tailwindcss&logoColor=cfa070)
![Capacitor](https://img.shields.io/badge/Capacitor-8_Android-1f1e1c?style=flat&logo=capacitor&logoColor=cfa070)

**Lector offline-first para móvil y Android diseñado para Manga, Cómics, PDF y EPUB.**
Almacenamiento 100 % local en `IndexedDB`, paginación GPU interrumpible 1:1 y explorador integrado de catálogos por API (MangaDex, OPDS y JSON).

</div>

---

## Vista previa interactiva

<div align="center">
  <img src="./docs/assets/reader-preview.svg" alt="Vista previa móvil de Lumina Reader" width="100%" />
</div>

---

## Características principales

| Módulo | Capacidades |
| --- | --- |
| **Motor de paginación GPU** | Carrusel de 3 paneles sobre pista única `translate3d`, arrastre 1:1 sin re-renders por frame, interrupción/reversión sin saltos y soporte completo para **Manga (RTL)**, **Cómic/Libro (LTR)** y **Webtoon (Scroll vertical)**. |
| **Soporte multiformato offline** | **PDF** con decodificadores WASM locales (`jbig2`, `openjpeg`, `qcms`), `cmaps` y fuentes estándar; **EPUB** con extracción de metadatos, portada y capítulos; **CBZ / ZIP / Imágenes** y **TXT / MD**. |
| **Gestión de memoria móvil** | Caché LRU acotada (`16` páginas activas con revocación automática de `blob:`), cola de render priorizada con cancelación (`AbortController`), deduplicación de cargas y pre-decodificación en segundo plano. |
| **Pestaña Explorar (Brújula)** | Conecta cualquier URL de **API JSON**, **feed OPDS** (Komga, Kavita, Calibre-Web) o **MangaDex API v5** (selector de capítulos por idioma y empaquetado automático a `.cbz`), con guardado persistente de fuentes. |
| **Ergonomía y personalización** | 4 temas (*Sumi Ink*, *Tinta Pura OLED*, *Papel Washi*, *Lino*), filtro de luz cálida regulable, modo para zurdos, marcadores por página, colecciones personalizadas y respaldo/restauración en `.json`. |

---

## Arquitectura del motor

<div align="center">
  <img src="./docs/assets/architecture-flow.svg" alt="Flujo de arquitectura de Lumina Reader" width="100%" />
</div>

### Estructura del proyecto

```text
Reader/
├── .github/workflows/
│   └── build-apk.yml           # CI: pruebas de simulación + compilación automática del APK
├── android/                    # Proyecto nativo Android (Capacitor 8)
├── docs/assets/                # Gráficos SVG animados del README
├── public/                     # Activos estáticos (favicon + pdfjs generado en postinstall)
├── scripts/
│   ├── setup-pdfjs.mjs         # Copia automática de WASM/cMaps/fuentes de pdfjs-dist
│   └── simulate-reader.ts      # Suite de 12 simulaciones de paginación, gestos y caché LRU
└── src/
    ├── components/
    │   ├── layout/             # BottomNav (5 pestañas), TopBar, MobileFrame
    │   ├── library/            # BookCard (cuadrícula y lista)
    │   └── modals/             # ImportModal, SortModal
    ├── views/                  # ReaderView, ExploreView, CollectionsView, RecentView, SettingsView
    ├── services/               # paginationEngine, pageCache, documentReader, fileProcessor, catalogApi
    ├── db/                     # readerDb (Dexie / IndexedDB: books, bookmarks, collections, apiSources)
    └── types/                  # Contratos TypeScript del dominio
```

---

## Inicio rápido

### Requisitos
- **Node.js 22+** (o LTS reciente)

### Desarrollo local
```bash
# 1. Instalar dependencias (prepara automáticamente los decodificadores offline de PDF.js)
npm install

# 2. Iniciar servidor de desarrollo (incluye proxy /__api_proxy para probar APIs sin CORS)
npm run dev
```

### Scripts disponibles

| Comando | Descripción |
| --- | --- |
| `npm run dev` | Levanta Vite en `http://localhost:5173` (con `host: true` para probar desde tu celular en la misma red Wi-Fi). |
| `npm run build` | Verifica tipos (`tsc -b`) y genera el bundle de producción en `dist/`. |
| `npm run lint` | Ejecuta `oxlint` sobre todo el código fuente. |
| `npm run test:sim` | Ejecuta las 12 simulaciones de paginación, gestos, LRU y cola priorizada (`node:test`). |
| `npm run cap:sync` | Compila `dist/` y sincroniza activos y plugins con `android/`. |

---

## Descargar el APK (sin instalar Java ni Android SDK)

Cada `push` a la rama `main` (o ejecución manual desde **Run workflow**) compila automáticamente el APK en GitHub Actions:

1. Abre la pestaña **[Actions → Build Android APK](https://github.com/ZurielGR415/Reader/actions/workflows/build-apk.yml)**.
2. Entra en la ejecución más reciente completada en verde.
3. Descarga el artefacto **`Lumina-Reader-apk`** en la sección **Artifacts** e instálalo en tu dispositivo Android.
