# Chrome Web Store listing (es)

Detailed description for the developer console (translated from [listing-en.md](listing-en.md), written for extension 0.12.x). Button names follow the extension's own strings. The short description comes from the manifest's `_locales`.

## Detailed description (plain text, paste as is)

Úsala con Claude Code, Codex o Claude. Sin necesidad de cuenta.

Haz que la IA que ya usas trabaje en tu propio Chrome: las páginas en las que tienes la sesión iniciada, tus pestañas, tus sesiones reales. Pídele que abra un sitio, lea una página, rellene un formulario, compare precios o reúna una tabla. No se envía nada a Trina. Si tu empresa usa Trina AX, también puedes vincular un equipo (ver "Con un equipo de Trina AX" más abajo).

Cómo empezar con Claude Code, Codex o Claude (Mac, Windows, Linux)
1. Añade la extensión a Chrome y haz clic en su icono.
2. Pulsa "Descargar el instalador" y abre el archivo que recibes: en Mac la aplicación Trina AX Setup, en Windows el programa de instalación, en Linux el paquete en tu aplicación de software. En Mac y Windows no hace falta terminal ni contraseña de administrador. Añade Trina AX a Claude Code, Codex y la aplicación de Claude, la que tengas; la página que se abre te avisa cuando termina.
3. Cierra por completo tu aplicación de IA y vuelve a abrirla.
4. Pídele a tu IA: "Abre example.com en mi Chrome y hazme un resumen."
5. ¿Usas varios perfiles de Chrome (trabajo, personal)? Los perfiles que ya tienen la extensión se conectan solos en menos de un minuto, y un perfil al que añadas la extensión después hace lo mismo, sin descargar nada más. "Conectar todos los perfiles" abre la página de la tienda en los que aún no la tienen.

Para desarrolladores, lo mismo desde un terminal (Mac, Linux): curl -fsSL https://trina.app/chrome/0.12.5/install.sh | sh

La primera vez que la IA quiere entrar en un sitio, una pequeña ventana te pregunta: permitir una vez, permitir siempre o no permitir. Cada tarea trabaja en su propia ventana en segundo plano, en un grupo de pestañas con el nombre de la tarea. Tus otras ventanas y pestañas no se tocan. Puedes detener cualquier tarea desde el icono de la extensión.

Con un equipo de Trina AX
Trina AX es un espacio de trabajo con IA para equipos. Abre tu equipo en una pestaña, haz clic en la extensión y pulsa Conectar. Entonces el chat de tu equipo puede trabajar en tu navegador, y el panel lateral (haz clic en el icono o pulsa Alt+Shift+T en Mac, Ctrl+Shift+Y en Windows y Linux) te permite preguntar sobre la página en la que estás, adjuntar una captura o un archivo y elegir qué IA responde. Las aprobaciones de sitios y el registro de auditoría quedan en manos de tu equipo.

Qué tal funciona
En nuestra prueba de 40 tareas en sitios web reales, con la misma IA para todas las herramientas, resolvió 30 de 40, tantas como la mejor herramienta que comparamos, y fue la más rápida cuando todas tuvieron éxito (mediana de 42,9 s frente a 58,7 s). Método y gráficos: https://github.com/trina-app/trina-ax/tree/main/chrome-extension

Seguridad integrada
• Decides tú. Mientras la IA trabaja, Chrome muestra la barra "started debugging this browser"; si la cierras, todo se detiene.
• Igual que Claude, la IA solo escribe una contraseña, un código o una clave cuando tú se la das, donde se lo pediste. Lo que diste aparece como [hidden key] en la respuesta y en los registros.
• Los sitios bancarios, de pagos y de criptomonedas siempre necesitan tu permiso explícito para ese sitio. Las direcciones de tu propio ordenador necesitan permiso por puerto.
• La extensión nunca lee tus cookies ni el almacenamiento de los sitios.
• Con Claude Code, Codex o Claude, el texto de las páginas y las capturas que pidió la IA van solo a esa aplicación de tu ordenador y, desde ahí, al proveedor de IA que elegiste. No van a Trina.

Instalación gratuita. Claude Code, Codex y Claude requieren sus propias cuentas.
