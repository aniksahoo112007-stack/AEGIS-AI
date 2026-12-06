import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import InstitutionSetupJourney from '../components/InstitutionSetupJourney';
import TeachingDeskIntro from '../components/TeachingDeskIntro';
describe('Phase05.2 role-specific glass entry points, rendered component fixtures only', () => {
  it('uses supplied institutional counts and actual management routes without creating records', () => {
    render(<MemoryRouter><InstitutionSetupJourney counts={{ departments: 2, classrooms: 3, subjects: 5, faculty: 4, activeStudents: 0 }}/></MemoryRouter>);
    const subjects = screen.getByRole('link', { name: /Subjects/ }), students = screen.getByRole('link', { name: /Students/ });
    expect(subjects).toHaveAttribute('href', '/app/administrator/subjects'); expect(subjects).toHaveTextContent('5');
    expect(students).toHaveTextContent('0'); expect(students).toHaveAttribute('href', '/app/administrator/students');
    expect(screen.getByRole('link', { name: 'Institution settings' })).toHaveAttribute('href', '/app/administrator/system');
  });
  it('keeps the selected classroom context in the dedicated faculty workspaces', () => {
    render(<MemoryRouter><TeachingDeskIntro classroomId="assigned-room"/></MemoryRouter>);
    expect(screen.getByRole('link', { name: /Attendance/ })).toHaveAttribute('href', '/app/faculty/attendance?classroom=assigned-room');
    expect(screen.getByRole('link', { name: /Assessments & grading/ })).toHaveAttribute('href', '/app/faculty/assessments?classroom=assigned-room');
    expect(screen.getByRole('link', { name: /Academic support/ })).toHaveAttribute('href', '/app/faculty/early-warning?classroom=assigned-room');
  });
});
