---
title: Configuración y búsqueda
description: El menú de su cuenta, la ventana Configuración, las notificaciones, la eliminación de su cuenta y la búsqueda con ⌘K en chats, conversaciones y personas, mensajes, proyectos, archivos, habilidades y más.
---

Todo lo relacionado con su propia cuenta está a un clic: su foto abajo de la barra de la izquierda.

## El menú de la cuenta

Haga clic en su foto abajo de la barra de la izquierda. En un teléfono, abra la pestaña **Yo**.

![El menú de la cuenta: su nombre, nombre de usuario y rol, luego Establecer su estado, Configuración y Cerrar sesión](../../images/settings/account-menu.webp "El menú de la cuenta")

| Elemento | Qué hace |
|---|---|
| **Establecer su estado** | Un estado corto con un emoji, que aparece junto a su nombre |
| **Configuración** | Abre la ventana Configuración, en su perfil |
| **Cerrar sesión** | Termina esta sesión |

Su uso está en **Configuración › Uso**, y los chats que eliminó están en **Historial eliminado**, en el menú **⋯** junto a **Historial de Trina** en su lista de
Trina (en un teléfono, abajo del menú **☰** de la pestaña **Trina**).

### Cambiar de equipo

En la app de escritorio, haga clic en el logotipo de su equipo arriba de la barra de la izquierda y elija **Cambiar de
equipo**: muestra sus equipos, igual que el menú **Equipo** de la app (⌘1–9). En la app del teléfono está en la pestaña **Yo**, bajo
su equipo. En un navegador web cada equipo tiene su propia dirección, así que no hay nada que cambiar.

## La ventana Configuración

Configuración se abre como una ventana sobre la página en la que está. Los enlaces como `/settings/usage` la abren en esa sección.
Todo lo que contiene es solo para usted; lo que se aplica a todo el equipo está en Administración.

| Grupo | Secciones |
|---|---|
| **Cuenta** | Perfil, Seguridad y dispositivos, Uso, Memoria, Permisos para Trina (y Navegador, consulte más abajo) |
| **Conexiones** | Conectores, Proveedores de IA (si el equipo permite que los miembros añadan sus propias cuentas), Trina AX MCP, Sitios del entorno de desarrollo (si el entorno de desarrollo está activado para usted) |
| **App** | Notificaciones, Aplicaciones, Acerca de |

Un [invitado](guests.md) solo ve sus propias secciones, como Perfil y Notificaciones. Un invitado que usa su propio inicio de sesión conecta su cuenta de Claude o ChatGPT en **Proveedores de IA**.

**Conectores** contiene sus conexiones con otros servicios: Google Drive, Gmail y las demás apps de Google, Slack y los
servicios de la lista. Abra uno para conectarlo, ver qué puede hacer la IA con él o desconectarlo; **Conectores** encima de su nombre
(en un teléfono, **‹ Conectores**) vuelve a la lista. Los enlaces antiguos como `/connectors` también la abren. Consulte
[Conexiones MCP](mcp.md).

:::steps
#### Busque una sección
Elija una sección a la izquierda, o escriba en **Buscar en la configuración**.

#### Cambie lo que necesite
El perfil, el idioma (English, 한국어, Bahasa Indonesia, 日本語, Español o 简体中文), el tema (claro, oscuro o el del sistema, en Perfil), su motor predeterminado, las notificaciones y más.

#### Ciérrela
Pulse **Esc** o elija **✕**. Vuelve a donde estaba.
:::

![La ventana Configuración: secciones a la izquierda, la sección Perfil a la derecha con foto, nombre, cargo, correo, nombre de usuario, rol, Eliminar la cuenta e idioma](../../images/settings/settings.webp "La ventana Configuración")

**Permisos para Trina** muestra aquello para lo que eligió **Permitir siempre** en una tarjeta de confirmación, y las carpetas de conversaciones en las que
permitió archivos nuevos. Si elimina uno, se le volverá a preguntar la próxima vez.

**Navegador** (en la app de escritorio, y en la web mientras **Permitir todos los sitios web** está activado) tiene **Permitir todos los sitios web**. Cuando está activado, la IA abre sitios web públicos sin preguntar cuando usted se lo pide, en sus chats y en las conversaciones. Las tareas programadas siguen preguntando. Las direcciones con cadenas largas y difíciles de leer o con una consulta larga siguen preguntando, pero eso solo detecta los tokens evidentes: una instrucción oculta en un documento, una página o un mensaje de una conversación puede hacer que la IA envíe cualquier cosa que pueda leer a cualquier sitio. También puede activarlo desde una tarjeta de dirección ("Permitir todos los sitios web (desactívelo en Configuración)"). En la app de escritorio, el mismo interruptor cubre el navegador propio de la app, que vuelve a preguntar una vez en su propia ventana. La sección aparece mientras su equipo lo permita.

En un teléfono, Configuración ocupa toda la pantalla. Primero aparece la lista de secciones, y **←** vuelve a ella.

![La pestaña Yo en un teléfono: su nombre, Actividad, su estado y luego las secciones de Configuración](../../images/settings/me-phone.webp "La pestaña Yo en un teléfono")

![Configuración en un teléfono: la sección Perfil a pantalla completa, con una flecha para volver y un botón para cerrar](../../images/settings/settings-phone.webp "Configuración en un teléfono")

## Notificaciones

**Configuración › Notificaciones** elige lo que le llega: los mensajes de las conversaciones (conversaciones directas y de grupo y
menciones, cada mensaje nuevo, o nada), las respuestas en sus hilos, las horas de **No molestar**, las tareas programadas,
las conexiones, las habilidades del equipo y **Chats compartidos conmigo**. En **Teléfono**, **Avisos en el teléfono solo cuando no estoy** mantiene
su teléfono en silencio mientras usa Trina en un ordenador. **Este dispositivo** tiene el sonido y, en un navegador, **Notificaciones
del navegador**.

Para el propietario y los administradores, **Teléfono › Notificaciones en el teléfono** elige adónde van las notificaciones de teléfono de todo el equipo:
**Push de Trina AX (predeterminado)**, **Desactivadas** o **Personalizado**, la dirección de su propio servicio push para su propia compilación de la
app del teléfono. Las notificaciones en un teléfono nunca contienen el contenido de archivos ni de conversaciones.

![Configuración › Notificaciones para el propietario: la sección Teléfono con Avisos en el teléfono solo cuando no estoy y Notificaciones en el teléfono en Push de Trina AX (predeterminado), y luego Este dispositivo](../../images/settings/notifications.webp "Notificaciones")

### Las notificaciones de una conversación

Cada conversación puede tener su propio nivel, como cuando silencia un chat de grupo en su teléfono:

1. Abra la conversación en **Chats**.
2. Pulse la campana arriba a la derecha, junto a **✦** y **⋯**. En un teléfono, pulse **⋯** arriba y elija
   **Ajustes de notificaciones**.
3. En **Notificarme de esta conversación**, elija una opción: **Predeterminado (según ajustes)** (muestra lo que eso da
   ahora a esta conversación), **Todos los mensajes**, **Solo menciones** o **Desactivadas**.

La marca pasa a su elección al momento, y con **Desactivadas** la campana aparece tachada.

![La campana de una conversación pulsada: Notificarme de esta conversación, con Predeterminado (según ajustes) · Solo menciones marcado, Todos los mensajes, Solo menciones y Desactivadas](../../images/settings/room-notify.webp "Las notificaciones de una conversación")

Los canales están en **Solo menciones** salvo que lo cambie; las conversaciones directas y de grupo, en **Todos los
mensajes**. Con **Solo menciones**, un mensaje nuevo pone el nombre de la conversación en negrita pero no suma ningún
número, ni en la lista, ni en **Chats**, ni en el icono de la app; un mensaje que le menciona muestra **@** y cuenta. Con
**Desactivadas**, el número es gris y no cuenta en ningún sitio.

## Verificación en dos pasos

El propietario y los administradores confirman que son ellos antes de cambiar la configuración del equipo, para que una
contraseña robada no baste para cambiar quién tiene acceso a qué. A los miembros nunca se les pide, y al iniciar sesión
tampoco: ni al registrarse, ni durante la primera configuración, ni al conectar la primera IA del equipo. En los equipos
alojados por Trina está siempre activada. En un servidor que su empresa gestiona por su cuenta, lo decide quien lo
gestiona ([`MYCEL_ADMIN_STEP_UP`](../../reference/environment.md)).

### Cuándo se le pide

- **Al abrir Administración.** La primera vez en un dispositivo, en lugar de la página aparece una tarjeta: **Confirme
  que es usted antes de cambiar la configuración del equipo**. Al confirmar, se abre la página.
- **Al cambiar una configuración del equipo desde otro lugar**, por ejemplo al añadir un programa para todos o al cambiar
  su propia contraseña (solo propietario y administradores). Primero aparece la misma tarjeta y después lo intenta de
  nuevo.
- **Una vez por dispositivo cada 30 días.** Tras una comprobación, ese navegador o esa app no vuelve a preguntar durante
  30 días. En un ordenador que usan otras personas, marque **Es un ordenador compartido (preguntar de nuevo la próxima
  vez)**.

### Formas de confirmar

| Forma | Qué hace |
|---|---|
| **Usar una llave de acceso** | Toque el sensor de huellas, mire a la cámara o introduzca el bloqueo de pantalla (Touch ID, Face ID, Windows Hello), o use un teléfono cercano o una llave de seguridad. La primera vez, la llave de acceso se crea en ese mismo toque (con su contraseña una vez si es su primera forma). |
| **Enviarme un código por mensaje de texto** | En los equipos alojados por Trina, cuando la tarjeta lo ofrece. Elija su país, escriba su número como lo marcaría en su país e introduzca el código de 6 dígitos que Google le envía. |
| **Usar una app de autenticación** | En **Otras formas**. Escanee el código QR con Google Authenticator o Microsoft Authenticator y escriba el código de 6 dígitos que muestra. |
| **Confirmar con Google** | En **Otras formas**, en un navegador web. Cuenta cuando su cuenta de Google usa su propia verificación en dos pasos. |
| **Usar un código de recuperación** | Justo después de su primera forma se muestran diez códigos, una sola vez: cópielos, descárguelos o imprímalos. Cada uno sirve una vez. |

Una llave de acceso pertenece al dispositivo o al gestor de contraseñas que la creó y a la dirección de este equipo. Si el
dispositivo o la app que usa no puede crear una, la tarjeta empieza por la siguiente forma. Tras varios códigos
erróneos, los códigos esperan unos minutos; los códigos de recuperación y las demás formas siguen funcionando, igual que
el resto de la app.

### Gestionar sus formas

**Configuración › Seguridad y dispositivos › Verificación en dos pasos** (propietario y administradores) muestra lo que
tiene:

- **Llaves de acceso**: cada una con su nombre y cuándo se usó por última vez, con **Quitar**. **Añadir** crea otra.
- **Mensaje de texto**: su número como "•••• 1234", con **Cambiar número** y **Quitar**.
- **App de autenticación**: **Añadir** o **Quitar**.
- **Verificación en dos pasos de Google**: cuenta por sí sola cuando inicia sesión con Google y Google pide su propio
  segundo paso.
- **Códigos de recuperación**: cuántos quedan, y **Crear códigos nuevos** (los anteriores dejan de funcionar).
- **Dispositivos de confianza**: los dispositivos que ahora no preguntan, y **Olvidar todos**.

Tenga más de una forma, para que perder el teléfono nunca le deje fuera de Administración. Añadir una forma le pide
confirmar de nuevo si su última comprobación fue hace más de 10 minutos. Quitar una forma termina los dispositivos de
confianza que esa forma aprobó: la próxima vez vuelven a preguntar. Si una llave de acceso o su número es la única forma
que tiene, añada otra antes de quitarla.

### Si ha perdido todas sus formas

Puede seguir iniciando sesión y usar todo excepto Administración.

- **Un administrador:** pídaselo al propietario del equipo. En **Administración › Miembros e invitaciones**, el
  propietario abre el menú de su fila, elige **Restablecer la verificación en dos pasos** e introduce su contraseña. Sus
  formas, códigos de recuperación y dispositivos de confianza se eliminan y se cierra su sesión en todas partes; la
  próxima vez que abra Administración, configurará una forma nueva.
- **El propietario:** en un equipo alojado por Trina, contacte con el soporte del alojamiento; comprueban que es usted
  antes de restablecer nada. En un servidor que gestiona su empresa, pídaselo a quien lo gestiona.

## Eliminar su cuenta

**Configuración › Perfil › Eliminar la cuenta** elimina su cuenta en este equipo 7 días después de pedirlo, con su contraseña. La
página indica la fecha, qué se elimina, qué pasa al archivo del propietario del equipo y qué se queda en el equipo. Hasta entonces
puede seguir usando su cuenta y pulsar **Conservar mi cuenta**. Se avisa al propietario del equipo y a los administradores; pueden eliminarla
antes, pero no impedirlo. La cuenta del propio propietario no se puede eliminar aquí: primero traspase el equipo.

![Configuración › Perfil › Eliminar la cuenta: la fecha en que se eliminará, qué se elimina, qué pasa a un archivo, qué se queda en el equipo y un botón Eliminar mi cuenta](../../images/settings/delete-account.webp "Eliminar la cuenta")

## Buscar con ⌘K

Pulse **⌘K** (Ctrl+K en Windows), o elija **Buscar** bajo **Preguntar a Trina**.

![La ventana de búsqueda: un cuadro de búsqueda, pestañas por tipo desde Todo hasta Apps y acciones rápidas](../../images/search/palette.webp "Buscar")

- **Las pestañas** acotan la búsqueda: Todo, Chats, Historial, Proyectos, Archivos, Habilidades, Programadas y Apps.
- **Sin escribir nada**, muestra lo que necesita su atención, sus chats y proyectos recientes y acciones rápidas como **Preguntar a Trina**.
- **Las conversaciones y las personas** por su nombre aparecen primero en la pestaña Todo: escriba parte de un nombre, o las consonantes iniciales de un nombre coreano ("ㄱㅈ" encuentra "견적"). Una conversación se abre. Una persona abre su chat 1:1 con ella; si todavía no tiene ninguno, se abre la lista de chat nuevo con esa persona marcada, y el chat solo empieza cuando pulsa su botón.
- **Los mensajes** de sus conversaciones (canales, mensajes directos y chats de grupo) se encuentran en la pestaña Todo, después de sus chats: quién lo escribió, dónde, cuándo y las palabras alrededor de lo que escribió. Solo se encuentra lo que vería si abriera ahora esa conversación. Elija uno para abrir la conversación en ese mensaje (una respuesta abre su hilo); **Ir a lo más reciente** le lleva de vuelta a lo más nuevo. También funciona una parte de una palabra: "견적" encuentra "견적서를".
- **Los archivos enviados en conversaciones** se encuentran por su nombre en las pestañas Todo y Archivos, después de los archivos de su equipo: el archivo, quién lo envió, dónde y cuándo. Solo se encuentran los archivos de mensajes que usted puede ver. Elija uno para abrir la conversación en el mensaje con el que se envió.
- **Cuenta cada palabra**, en cualquier orden: "견적서 보내" encuentra "견적서를 보내드렸어요" en mensajes, chats y nombres de archivo.
- **Teclas:** ↑ y ↓ mueven, Intro abre, ← y → cambian de pestaña, Esc cierra.
- Los **filtros** bajo el cuadro acotan los mensajes y archivos encontrados: **Esta conversación** (cuando abrió la búsqueda en una conversación), **Enviados por mí** y **Me mencionan**. Escribir `from:me` o `mentions:me` hace lo mismo.
- Al escribir, la última fila es **Preguntar a Trina: «…»** (la primera en un teléfono). Elíjala, o pulse **⌘Enter** (Ctrl+Enter) desde cualquier fila, y empieza un chat nuevo solo suyo con lo que escribió. Trina busca en sus chats anteriores, sus conversaciones y sus archivos y responde con enlaces. Enter sigue abriendo el primer resultado.

| Teclas | Qué hacen |
| --- | --- |
| **⌘K** (Ctrl+K) | Abre la búsqueda desde cualquier lugar. |
| **⌘Enter** (Ctrl+Enter) con texto escrito | Pregunta a Trina con ese texto, en un chat nuevo solo suyo. |
| **⌘F** (Ctrl+F) en un canal, mensaje directo, chat de grupo o hilo | Abre la búsqueda con **Esta conversación** activada. El menú **⋯** de la conversación también tiene **Buscar en esta conversación**. |
| **⌘F** (Ctrl+F) en un chat con la IA, el visor de archivos, o con un archivo o artefacto abierto al lado | Busca en la página, como antes. |
| **⌘F** (Ctrl+F) en cualquier otro lugar | Lo mismo que ⌘K. |
| **⌘F** otra vez con la búsqueda abierta | Vuelve al cuadro de búsqueda, con su texto seleccionado. Para buscar en la página, use **Editar › Buscar…** en la aplicación de escritorio. |

![La búsqueda encuentra una palabra en un mensaje de una conversación: quién lo escribió, en qué conversación y cuándo](../../images/search/messages.webp "La búsqueda también encuentra mensajes")

## Trina encuentra sus chats anteriores

Pregunte a Trina por un chat anterior («¿qué decidimos sobre el logo la semana pasada?») y buscará en sus propios chats y en los chats compartidos que puede abrir ahora. Responde con el título y la fecha de cada chat, las líneas que coinciden y un enlace que abre el chat en ese mensaje. Nunca busca en los chats privados de otras personas, tampoco los de administradores. En un chat compartido, un chat que alguien allí no puede abrir solo se muestra si usted lo permite en la tarjeta.
