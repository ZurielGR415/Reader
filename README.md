<div align="center">

<img src="./docs/assets/banner.svg" alt="Lumina Reader" width="100%" />

<br />

[![Descargar APK para Android](https://img.shields.io/badge/Descargar_APK_Directo-Lumina--Reader.apk-cfa070?style=for-the-badge&logo=android&logoColor=151413)](https://github.com/ZurielGR415/Reader/releases/latest/download/Lumina-Reader.apk)
[![Ver Releases](https://img.shields.io/badge/GitHub-Releases-1f1e1c?style=for-the-badge&logo=github&logoColor=f5f0e6)](https://github.com/ZurielGR415/Reader/releases/latest)
[![Build](https://github.com/ZurielGR415/Reader/actions/workflows/build-apk.yml/badge.svg)](https://github.com/ZurielGR415/Reader/actions/workflows/build-apk.yml)

**Tu biblioteca portátil de Manga, Cómics, Libros y PDF — privada, rápida y 100 % sin conexión.**
Sin registros, sin anuncios y sin subir tus archivos a ningún servidor externo.

</div>

---

## Así se siente leer en Lumina

<div align="center">
  <img src="./docs/assets/reader-preview.svg" alt="Vista previa móvil de Lumina Reader" width="100%" />
</div>

---

## ¿Por qué elegir Lumina Reader?

- **Un lector para todos tus formatos:** abre archivos **PDF**, **EPUB**, **CBZ / ZIP**, **TXT / MD** e imágenes directamente desde tu teléfono sin tener que convertir nada.
- **Adaptado a cada obra:** cambia en un toque entre **Manga (derecha a izquierda)**, **Cómic / Libro (izquierda a derecha)** y **Webtoon (desplazamiento vertical continuo)**.
- **Gestos cómodos para leer con una mano:**
  - Desliza o toca los bordes laterales para pasar de página al instante.
  - Toca el centro para mostrar u ocultar los controles, o haz doble toque en el centro (o pellizca) para hacer zoom.
  - Activa el **Modo para Zurdos** si prefieres avanzar con el pulgar izquierdo.
- **Descansa la vista de noche:** elige entre 4 temas (*Sumi Ink*, *Tinta Pura OLED*, *Papel Washi* y *Lino*) y regula el **filtro protector de luz cálida**.
- **Pestaña Explorar (Brújula):** conecta tus catálogos favoritos —incluyendo **MangaDex**, **Gutendex** o servidores propios **OPDS** como Komga, Kavita y Calibre-Web— para buscar obras y descargar capítulos directo a tu biblioteca.
- **Tus libros siempre seguros:** guarda marcadores por página, organiza tus obras en colecciones personalizadas y exporta o restaura una **copia de seguridad (`.json`)** cuando cambies de dispositivo.

---

## Cómo empezar

<div align="center">
  <img src="./docs/assets/how-to-use.svg" alt="Cómo empezar a usar Lumina Reader" width="100%" />
</div>

### Instalar en Android (1 clic)
1. Toca aquí para descargar el instalador directo: **[Descargar Lumina-Reader.apk](https://github.com/ZurielGR415/Reader/releases/latest/download/Lumina-Reader.apk)** *(también disponible en la barra lateral derecha bajo **Releases**)*.
2. Abre el archivo `Lumina-Reader.apk` en tu teléfono Android y pulsa **Instalar** *(si Android te pide permiso para instalar desde el navegador, acéptalo)*.

### Añadir tu primer libro o manga
- **Desde tu teléfono:** abre **Biblioteca**, toca el botón **`+`** y selecciona cualquier archivo `.pdf`, `.epub`, `.cbz`, `.zip` o `.txt`.
- **Desde internet:** abre la pestaña **Explorar** (ícono de brújula), pega el enlace de tu API o toca **MangaDex (ES)** para buscar mangas y descargar capítulos listos para leer sin conexión.

---

<details>
<summary><strong>¿Eres desarrollador? — Estructura del código y compilación local</strong></summary>

<br />

### Requisitos
- Node.js 22+

### Comandos principales
```bash
npm install        # Instala dependencias y prepara los decodificadores offline de PDF.js
npm run dev        # Inicia el servidor local en http://localhost:5173 (con proxy anti-CORS)
npm run build      # Verifica tipos TypeScript y genera dist/
npm run lint       # Ejecuta oxlint
npm run test:sim   # Ejecuta la suite de 12 simulaciones de paginación, gestos y caché LRU
npm run cap:sync   # Sincroniza dist/ con el proyecto nativo Android (Capacitor 8)
```

### Estructura del repositorio
```text
Reader/
├── .github/workflows/build-apk.yml   # Compilación automática del APK en GitHub Actions
├── android/                          # Proyecto nativo Android (Capacitor 8)
├── docs/assets/                      # Gráficos SVG animados de documentación
├── scripts/                          # Automatización de PDF.js y simulaciones de lectura
└── src/
    ├── components/
    │   ├── layout/                   # BottomNav, TopBar, MobileFrame
    │   ├── library/                  # BookCard
    │   └── modals/                   # ImportModal, SortModal
    ├── views/                        # ReaderView, ExploreView, CollectionsView, RecentView, SettingsView
    ├── services/                     # paginationEngine, pageCache, documentReader, fileProcessor, catalogApi
    ├── db/                           # readerDb (Dexie / IndexedDB)
    └── types/                        # Tipos TypeScript
```

</details>
