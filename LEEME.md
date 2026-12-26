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

Por defecto, los recuerdos se guardan solo en el navegador de ese dispositivo. Para compartir un diario entre dos personas, configura Supabase como se explica abajo; mientras no esté configurado, usa **Ajustes** > **hacer copia** y luego **restaurar** para pasarlos manualmente.
En pantallas pequeñas, los cuadros de animación del libro se reducen en memoria y las fotos de las páginas se cargan bajo demanda; los archivos de tus fotos no se modifican.

## Compartir y sincronizar entre dos personas

La sincronización usa un proyecto de Supabase. Cada persona tiene su propia cuenta; un código de invitación une ambas cuentas al mismo diario. El diario admite dos integrantes y los cambios compartidos requieren conexión a internet.

1. Crea un proyecto en [Supabase](https://supabase.com/).
2. En el **SQL Editor** del proyecto, ejecuta una vez el contenido de `supabase/setup.sql`. Esto crea las tablas, reglas de acceso privado, imágenes y funciones de invitación. Si ya habías ejecutado ese archivo, no lo repitas: ejecuta `supabase/multiple-photos.sql` para permitir hasta cuatro fotos por página y `supabase/page-decorations.sql` para actualizar el formato de decoraciones. Si ya ejecutaste esa migración antes, vuelve a ejecutar su versión actualizada.
3. En los ajustes de API del proyecto, copia la **Project URL** y la clave pública **anon/publishable** en `js/cloud-config.js`. No pongas una clave `service_role` en el sitio.
4. En **Authentication > URL Configuration**, configura como `Site URL` la dirección HTTPS publicada de este diario y añádela a `Redirect URLs`.
5. Publica de nuevo la carpeta. En cada teléfono, abre la misma dirección e instala la PWA desde Safari (iPhone) o Chrome (Android).
6. En **Ajustes** > **sincronizar entre dispositivos**, la primera persona crea una cuenta, confirma el correo si se lo pide, inicia sesión y crea el diario. Luego genera un código de un solo uso (vence en siete días) y se lo comparte a la otra persona.
7. La segunda persona crea su propia cuenta, inicia sesión y escribe el código para unirse. En cada teléfono, pulsa **añadir recuerdos de este dispositivo** para copiar al diario compartido los recuerdos que ya estaban guardados allí. Esta copia no borra los originales locales.

Cada foto elegida crea su propia página. Para añadir más a una página, abre la foto y pulsa **agregar más fotos**; admite hasta cuatro en total. La nota queda compartida por las fotos de esa página.

Cada recuerdo tiene un botón **✿** para elegir marcos con diseños y colores en los bordes de sus fotos, sin cambiar el fondo de la página. El marco también aparece al ampliar la foto para escribir una nota. Puedes agregar stickers sin límite, arrastrarlos a cualquier parte de la página y quitar el último agregado con un solo botón. Los cambios se guardan junto a la página, se incluyen en las copias y se sincronizan en el diario compartido.

El almacenamiento compartido es privado y las políticas de la base de datos limitan el acceso a los integrantes del diario. La clave pública del cliente no sustituye esas políticas: conserva `supabase/setup.sql` y no publiques nunca una clave `service_role`. «Hacer copia» y «restaurar» siguen disponibles como respaldo. Cuando no haya conexión, las entradas compartidas no se pueden guardar; los recuerdos locales anteriores no se sincronizan automáticamente.

## Dónde está cada cosa
| Archivo | Contenido |
|---|---|
| `index.html` | Estructura y textos de la bienvenida y diálogos |
| `css/app.css` | Colores, tamaños y diseño |
| `manifest.webmanifest`, `sw.js` | Instalación en celular y uso sin conexión |
| `js/app.js` | Arranque, abrir/cerrar, añadir logros, copias |
| `js/pages.js` | Diseño de las páginas (un logro por página, fechas, fotos y notas completas) |
| `js/look.js` | Menú Ajustes: tapas, renglones y letras |
| `js/stats.js` | Estadísticas del diario (Ajustes > ver estadísticas) |
| `js/zoom.js` | Vista ampliada de un logro |
| `js/storage.js` | Guardado |
| `js/cloud.js`, `js/cloud-config.js`, `supabase/` | Sincronización privada con Supabase entre dos cuentas y migraciones |
| `js/book.js`, `js/turn.js` | Libro y paso de página |
| `art/` | Imágenes del libro y diseños vectoriales originales de las tapas roja y rosa |

## Añadir una interfaz nueva
1. Añade su HTML en `index.html`, por ejemplo `<div id="stats" class="hit" hidden></div>`.
2. Dale estilo en `css/app.css`.
3. Crea `js/stats.js` e impórtalo desde `js/app.js`.

## A tener en cuenta
- Los logros guardados en claude.ai no aparecen en local. Haz allí una copia (Ajustes > hacer copia) y restáurala aquí.
- Las funciones de app de escritorio dependen de claude.ai y no funcionan en local.
- La letra Mansalva se obtiene de Google Fonts; el diario intenta guardarla para usarla sin conexión después de cargarla una vez con internet.
- Editar estos archivos no cambia la versión de claude.ai.
