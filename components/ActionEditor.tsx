import React, { useEffect } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';

interface Props {
  value: string;
  onChange: (html: string) => void;
}

const ActionEditor: React.FC<Props> = ({ value, onChange }) => {
  const editor = useEditor({
    extensions: [StarterKit.configure({ code: false, codeBlock: false, heading: false,
      horizontalRule: false })],
    content: value || '',
    immediatelyRender: false,
    editorProps: {
      attributes: {
        'aria-label': 'Registro de acciones realizadas',
        class: 'min-h-40 p-3 text-sm text-gray-800 outline-none focus-visible:ring-2 focus-visible:ring-brand-500'
      }
    },
    onUpdate: ({ editor: instance }) => onChange(instance.getHTML())
  });

  // Selecting a different case must update the editor without creating a save loop.
  useEffect(() => {
    if (editor && editor.getHTML() !== (value || '<p></p>')) {
      editor.commands.setContent(value || '', { emitUpdate: false });
    }
  }, [editor, value]);

  const buttons = [
    { label: 'Negrita', text: 'N', active: 'bold', action: () => editor?.chain().focus().toggleBold().run() },
    { label: 'Cursiva', text: 'C', active: 'italic', action: () => editor?.chain().focus().toggleItalic().run() },
    { label: 'Subrayado', text: 'S', active: 'underline', action: () => editor?.chain().focus().toggleUnderline().run() },
    { label: 'Lista', text: '• Lista', active: 'bulletList', action: () => editor?.chain().focus().toggleBulletList().run() },
    { label: 'Numeración', text: '1. Lista', active: 'orderedList', action: () => editor?.chain().focus().toggleOrderedList().run() }
  ];

  return (
    <div className="action-editor rounded-lg border border-gray-300 overflow-hidden">
      <div className="flex flex-wrap gap-1 border-b border-gray-200 bg-gray-50 p-2" role="toolbar" aria-label="Formato de texto">
        {buttons.map(button => (
          <button key={button.label} type="button" aria-label={button.label}
            aria-pressed={editor?.isActive(button.active) || false} onClick={button.action}
            className={`rounded px-2 py-1 text-xs font-semibold ${editor?.isActive(button.active) ? 'bg-brand-100 text-brand-700' : 'text-gray-600 hover:bg-gray-200'}`}>
            {button.text}
          </button>
        ))}
        <button type="button" onClick={() => editor?.chain().focus().unsetAllMarks().clearNodes().run()}
          className="rounded px-2 py-1 text-xs text-gray-600 hover:bg-gray-200">Limpiar formato</button>
      </div>
      <EditorContent editor={editor} />
    </div>
  );
};

export default ActionEditor;
