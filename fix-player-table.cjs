const fs = require('fs');
let content = fs.readFileSync('components/PlayerTable.tsx', 'utf8');
content = content.replace(/^import AddPlayerModal from ".\/AddPlayerModal";\\nimport PlayerStatusModal from ".\/PlayerStatusModal";\\n/, '');
content = "import AddPlayerModal from './AddPlayerModal';\nimport PlayerStatusModal from './PlayerStatusModal';\n" + content;
fs.writeFileSync('components/PlayerTable.tsx', content);
