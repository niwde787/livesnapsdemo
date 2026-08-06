const fs = require('fs');

function updateFile(file) {
    let content = fs.readFileSync(file, 'utf8');
    
    // Pattern for simple fetch (no config)
    content = content.replace(/const response = await fetch\('\/api\/gemini\/generate', \{[\s\S]*?body: JSON.stringify\(\{([\s\S]*?)\}\)\s*\}\);\s*if \(\!response\.ok\) \{[\s\S]*?throw new Error\([\s\S]*?\);\s*\}\s*const data = await response\.json\(\);/g, 
        'const data = await callGeminiApi({$1});');
        
    fs.writeFileSync(file, content);
}

updateFile('components/QuarterSummaryModal.tsx');
updateFile('components/InsightsView.tsx');
updateFile('components/PlayerStatusModal.tsx');
updateFile('components/ViewerExperience.tsx');
