<?php
// Renders PHP twins as a live site does: a warning does not stop the page. scripts/php-render.php turns warnings into
// errors, which hides a value such as `1"><i>`: PHP counts with it as a number (with a warning) and then prints it raw.
//
//   php render-php-like-a-site.php < cases.json
//       cases: [{ "template": "components/…/button.template.php", "function": "ds_render_button", "args": {…} }, …]
//       Prints a JSON list of { "html": … } or { "error": … }.
declare(strict_types=1);

error_reporting(0);
$results = [];
foreach (json_decode((string) stream_get_contents(STDIN), true, 512, JSON_THROW_ON_ERROR) as $case) {
    try {
        require_once __DIR__ . '/../../' . $case['template'];
        $results[] = ['html' => $case['function']($case['args'])];
    } catch (Throwable $error) {
        $results[] = ['error' => $error->getMessage()];
    }
}
echo json_encode($results, JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE);
