"use client";

import { useEffect } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import LinkExtension from "@tiptap/extension-link";
import Placeholder from "@tiptap/extension-placeholder";
import {
  Bold,
  Heading2,
  Heading3,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  Minus,
  Quote,
} from "lucide-react";

import { safeExternalUrl } from "@/lib/htmlSanitize";

interface RichTextEditorProps {
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
  readOnly?: boolean;
}

export function RichTextEditor({
  value,
  onChange,
  placeholder = "Describe the schedule, highlights, eligibility, and what students should bring...",
  readOnly = false,
}: RichTextEditorProps) {
  const editor = useEditor({
    extensions: [
      StarterKit,
      LinkExtension.configure({ openOnClick: false }),
      Placeholder.configure({ placeholder }),
    ],
    content: value || "",
    editable: !readOnly,
    immediatelyRender: false,
    onUpdate: ({ editor: instance }) => {
      onChange(instance.getHTML());
    },
    editorProps: {
      attributes: {
        class:
          "rich-content min-h-[150px] p-3.5 font-body text-body-sm text-on-surface bg-surface/80 focus:outline-none",
      },
    },
  });

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!readOnly);
  }, [editor, readOnly]);

  useEffect(() => {
    if (!editor) return;
    if (value !== editor.getHTML()) {
      editor.commands.setContent(value || "", false);
    }
  }, [value, editor]);

  const setLink = () => {
    if (!editor) return;
    const previousUrl = editor.getAttributes("link").href as string | undefined;
    const url = window.prompt("Enter link URL (https://, http://, or mailto:)", previousUrl || "https://");
    if (url === null) return;
    const trimmed = url.trim();
    if (trimmed === "") {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      return;
    }
    const safeUrl = safeExternalUrl(trimmed, { allowMailto: true });
    if (!safeUrl) {
      window.alert("Please enter a valid http://, https://, or mailto: URL.");
      return;
    }
    editor.chain().focus().extendMarkRange("link").setLink({ href: safeUrl }).run();
  };

  if (!editor) {
    return (
      <div className="border border-border-subtle rounded p-3.5 min-h-[150px] glass-input text-body-sm text-on-surface-muted">
        Loading editor...
      </div>
    );
  }

  const toolBtn = (active: boolean) =>
    `p-1.5 rounded-sm transition-colors ${
      active
        ? "bg-primary-container text-primary"
        : "text-on-surface-secondary hover:bg-surface-subtle hover:text-on-surface"
    }`;

  return (
    <div className="border border-border-subtle rounded overflow-hidden">
      {!readOnly && (
      <div
        role="toolbar"
        aria-label="Rich text formatting"
        className="px-2.5 py-1.5 bg-surface-subtle/50 border-b border-border-subtle flex flex-wrap items-center gap-1"
      >
        <button
          type="button"
          aria-label="Bold"
          onClick={() => editor.chain().focus().toggleBold().run()}
          className={toolBtn(editor.isActive("bold"))}
        >
          <Bold className="w-4 h-4" />
        </button>
        <button
          type="button"
          aria-label="Italic"
          onClick={() => editor.chain().focus().toggleItalic().run()}
          className={toolBtn(editor.isActive("italic"))}
        >
          <Italic className="w-4 h-4" />
        </button>
        <button
          type="button"
          aria-label="Heading 2"
          onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
          className={toolBtn(editor.isActive("heading", { level: 2 }))}
        >
          <Heading2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          aria-label="Heading 3"
          onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
          className={toolBtn(editor.isActive("heading", { level: 3 }))}
        >
          <Heading3 className="w-4 h-4" />
        </button>
        <button
          type="button"
          aria-label="Bullet list"
          onClick={() => editor.chain().focus().toggleBulletList().run()}
          className={toolBtn(editor.isActive("bulletList"))}
        >
          <List className="w-4 h-4" />
        </button>
        <button
          type="button"
          aria-label="Ordered list"
          onClick={() => editor.chain().focus().toggleOrderedList().run()}
          className={toolBtn(editor.isActive("orderedList"))}
        >
          <ListOrdered className="w-4 h-4" />
        </button>
        <button
          type="button"
          aria-label="Quote"
          onClick={() => editor.chain().focus().toggleBlockquote().run()}
          className={toolBtn(editor.isActive("blockquote"))}
        >
          <Quote className="w-4 h-4" />
        </button>
        <button
          type="button"
          aria-label="Divider"
          onClick={() => editor.chain().focus().setHorizontalRule().run()}
          className={toolBtn(false)}
        >
          <Minus className="w-4 h-4" />
        </button>
        <button
          type="button"
          aria-label="Add link"
          onClick={setLink}
          className={toolBtn(editor.isActive("link"))}
        >
          <LinkIcon className="w-4 h-4" />
        </button>
      </div>
      )}
      <EditorContent editor={editor} />
    </div>
  );
}
