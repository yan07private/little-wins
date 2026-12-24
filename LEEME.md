# Little Wins: cómo editarlo

## Abrirlo
1. Descomprime el ZIP y en VS Code elige Archivo > Abrir carpeta > `little-wins`.
2. No abras `index.html` con doble clic: los módulos de JavaScript necesitan un servidor.
   - Extensión **Live Server**: clic derecho en `index.html` > *Open with Live Server*.
   - O en la terminal: `python -m http.server 8000` (en Mac, `python3`) y entra en http://localhost:8000

## Instalarlo en un celular
El diario se puede instalar como una aplicación web (PWA), pero primero hay que publicar esta carpeta completa en un sitio con HTTPS.
1. Abre la dirección del sitio en el celular y espera a que cargue el diario una vez con internet.
2. En Android, abre el menú de Chrome y elige **Instalar aplicación** o **Añadir a pantalla principal**.
3. En iPhone, abre el sitio en Safari, toca **Compartir** y elige **Añadir a pantalla de inicio**.

Los recuerdos se guardan en el almacenamiento del navegador de ese celular, no en la nube. Para pasarlos desde otro dispositivo, usa «Aa» > **hacer copia** y luego **restaurar**. Conserva una copia de respaldo.
En pantallas pequeñas, los cuadros de animación del libro se reducen en memoria y las fotos de las páginas se cargan bajo demanda; los archivos de tus fotos no se modifican.

## Dónde está cada cosa
| Archivo | Contenido |
|---|---|
| `index.html` | Estructura y textos de la bienvenida y diálogos |
| `css/app.css` | Colores, tamaños y diseño |
| `manifest.webmanifest`, `sw.js` | Instalación en celular y uso sin conexión |
| `js/app.js` | Arranque, abrir/cerrar, añadir logros, copias |
| `js/pages.js` | Diseño de las páginas (un logro por página, fechas, fotos y notas completas) |
| `js/look.js` | Menú «Aa»: tapas, renglones y letras |
| `js/stats.js` | Estadísticas del diario («Aa» > ver estadísticas) |
| `js/zoom.js` | Vista ampliada de un logro |
| `js/storage.js` | Guardado |
| `js/book.js`, `js/turn.js` | Libro y paso de página |
| `art/` | Imágenes del libro y diseños vectoriales originales de las tapas roja y rosa |

## Añadir una interfaz nueva
1. Añade su HTML en `index.html`, por ejemplo `<div id="stats" class="hit" hidden></div>`.
2. Dale estilo en `css/app.css`.
3. Crea `js/stats.js` e impórtalo desde `js/app.js`.

## A tener en cuenta
- Los logros guardados en claude.ai no aparecen en local. Haz allí una copia («Aa» > hacer copia) y restáurala aquí.
- Las funciones de app de escritorio dependen de claude.ai y no funcionan en local.
- La letra Mansalva se obtiene de Google Fonts; el diario intenta guardarla para usarla sin conexión después de cargarla una vez con internet.
- Editar estos archivos no cambia la versión de claude.ai.
