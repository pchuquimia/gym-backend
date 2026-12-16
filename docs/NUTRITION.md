# Alimentación del alumno

El coach asigna un plan diario que se repite desde `startsOn`. Cada plan contiene
entre una y ocho comidas, con alimentos, cantidades, horario e indicaciones.
Las calorías y los macronutrientes son opcionales y corresponden a la cantidad
indicada de cada alimento. El buscador acepta cantidad + alimento, por ejemplo `200g de pechuga de pollo`,
consulta USDA FoodData Central y escala los nutrientes por 100 g a esa cantidad.
El coach selecciona la preparación correcta (crudo/cocido). Cambiar la cantidad
en g o kg recalcula desde los valores originales, sin acumular redondeos.
La entrada manual sigue disponible. No se utiliza una base de datos de Fitia.

Las búsquedas agrupan hasta 15 variantes distintas según la descripción de USDA. El buscador prioriza los cortes, preparaciones y variedades reconocibles. Cuando se desconoce la traducción, puede conservar el nombre original. «Carne» se interpreta como carne de res. Para otros tipos, escribe el nombre específico.

Si el catálogo indica el peso de una unidad, el resultado puede incluir `suggestedPortion`. La interfaz la aplica solo cuando no se especificó un peso. Los valores de la respuesta siempre corresponden a la cantidad consultada.

El editor también permite elegir una medida del catálogo y escribir el número
de unidades (por ejemplo, 5 huevos grandes). Las medidas se consultan al
seleccionar un alimento y se guardan en caché durante seis horas. El peso por
unidad proviene de `foodPortions` de USDA; no se presupone un peso para cada
huevo. Si no hay medidas disponibles, se puede usar peso o introducir una
cantidad manual con macros opcionales.

`GET /api/nutrition/foods/:foodId/portions` devuelve las medidas disponibles para
coaches, administradores y alumnos con plan. Una cantidad por unidades conserva su número,
descripción, peso por unidad y peso total en `nutritionSource.portion`. El
servidor comprueba la conversión y recalcula los nutrientes al guardar el plan;
el diario conserva esa información en su snapshot.

## Acceso y endpoints

- `GET /api/nutrition/day?dateKey=YYYY-MM-DD&timezone=America/La_Paz` devuelve el diario del alumno o administrador autenticado.
- `GET /api/nutrition/recent` devuelve hasta 12 comidas de los últimos 30 diarios del usuario y su vinculación actual. Incluye solo los alimentos registrados, también los que se marcaron por separado.
- `GET /api/nutrition/foods/search?q=...` admite nombres con peso o códigos de barras de 8, 12, 13 o 14 dígitos. Para códigos solo se devuelven coincidencias exactas del catálogo de productos de USDA.
- `GET /api/nutrition/week?start=YYYY-MM-DD` devuelve las fechas con registros completos o parciales del usuario en los siete días desde esa fecha.
- `PATCH /api/nutrition/day` permite marcar, registrar o desmarcar una comida propia.
- `POST /api/nutrition/analyze` estima alimentos y cantidades sin guardar el registro.
- `GET /api/nutrition/athletes/:athleteId?timezone=America/La_Paz`: planes, día actual y hasta 14 días registrados.
- `POST /api/nutrition/athletes/:athleteId/plans`: publica una nueva versión del plan.

El coach solo puede gestionar alumnos actualmente vinculados y activos. El rol
Admin tampoco permite acceder a dietas de alumnos de otros coaches. Las cuentas
demo se limitan a su workspace. Los cambios de vinculación se comprueban en la
base de datos, incluso si la sesión está en caché.

Los favoritos y alimentos creados se guardan en el navegador por cuenta. El historial se obtiene del servidor. El dictado depende de la compatibilidad con reconocimiento de voz y se puede sustituir por texto.

## Registro por día y versiones

Antes del primer registro se utiliza el plan con la fecha de inicio más reciente
que no supere el día consultado. El primer check guarda una copia del plan en
NutritionDay. Las modificaciones posteriores conservan esa copia para ese día;
los días sin registro usan la nueva versión. Las actualizaciones concurrentes de
comidas usan operaciones atómicas y un índice único por alumno, coach y fecha.

El frontend envía su zona horaria IANA. El servidor valida fechas y bloquea
checks de días futuros. Los totales se muestran solo cuando todos los alimentos
relevantes incluyen ese dato; los datos faltantes no se interpretan como cero.
La eliminación de cuentas y de workspaces demo incluye los nuevos modelos.

## Registro manual y por foto

El alumno puede marcar la comida asignada o registrar lo que realmente comió.
Admin cuenta con un diario personal de cuatro comidas independiente de los alumnos.
El cliente envía `dateKey`, `timezone`, `planId` y `mealId` en las dos operaciones.
Para confirmar el consumo usa PATCH con `completed: true` y un arreglo `foods`
de hasta 30 alimentos. Ese arreglo reemplaza la comida en los totales consumidos
y se guarda en `consumed[mealId]`. La meta se calcula con el plan original.
Desmarcar la comida elimina el arreglo del día elegido.

Si el usuario marca solo algunos alimentos, PATCH recibe
`completed: false` y `selectedFoodIndexes`, una lista de índices únicos desde
cero sobre la lista personalizada si existe o sobre la copia del plan del día.
Una lista vacía desmarca todo y conserva los alimentos personalizados.
Cada alimento seleccionado suma sus
nutrientes. Al marcar el último, el cliente envía `completed: true` sin índices.
También se pueden enviar `foods` e índices juntos para añadir alimentos sin
contar los que todavía están pendientes.

Admin puede configurar su diario personal mediante `PATCH /api/nutrition/goals`.
El cuerpo acepta `{"goals":{"calories":2000,"protein":100,"carbs":250,"fat":65}}`.
Solo se requieren las calorías. Los otros valores se expresan en gramos.
Enviar `{"goals":null}` quita las metas. El diario devuelve las metas actuales
de la cuenta al consultar o actualizar el día. Los alumnos mantienen las metas
calculadas a partir de la dieta asignada por el coach.

Configura `OPENAI_API_KEY` solo en el backend y reinicia el servicio. El modelo
predeterminado es `gpt-5.4-mini` y se puede cambiar con `OPENAI_MEAL_MODEL`.
Para analizar un plato, el navegador reduce la foto a 1280 píxeles de lado máximo
y envía un JPEG en `image` como URL de datos. El servidor envía la imagen a
OpenAI con `store: false`. RirFit no guarda la imagen en el diario.
El análisis admite hasta 20 solicitudes por usuario por hora y por instancia
del servidor. No está disponible para cuentas demo.

Se devuelve una lista de alimentos con peso estimado y nutrientes por 100 g.
Si la respuesta incluye una posición válida, el escáner coloca una etiqueta
en la foto. Las coordenadas son porcentajes desde la esquina superior izquierda
y solo se usan en la vista previa.
El servidor recalcula los valores de cada porción al confirmar. El usuario puede
corregir el peso, sustituir alimentos o editar los macros antes de guardar.
Sin clave o ante un error de análisis continúa disponible la entrada manual.

## Catálogo nutricional

Configura `USDA_API_KEY` en el entorno privado del backend. Se obtiene desde
https://fdc.nal.usda.gov/api-guide/. Nunca se envía al navegador.
En desarrollo, sin clave, se utiliza DEMO_KEY con límites de consulta reducidos;
en producción una clave propia es necesaria. El catálogo admite búsquedas con
nombres comunes en español mediante alias y conserva la descripción original
para elegir el alimento y su preparación. No interpreta recetas completas.

`GET /api/nutrition/foods/search?q=200g%20de%20pechuga%20de%20pollo` está restringido
a coaches, administradores y alumnos con plan. Las búsquedas usan caché de seis horas y comparten
consultas simultáneas. Solo se ofrecen fichas con kcal, proteínas, carbohidratos
y grasas completos; los datos faltantes no se inventan.

Cada alimento calculado conserva proveedor, ID, descripción, gramos y valores
por 100 g. Al asignar una dieta se comprueba que la cantidad coincida y se
recalculan los totales antes de guardar. Modificar los macros manualmente
elimina la vinculación con la ficha, evitando atribuir valores editados a USDA.
